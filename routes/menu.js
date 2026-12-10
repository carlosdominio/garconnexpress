const crypto = require('crypto');
const express = require('express');
const {
  menuCache,
  menuImgBufferCache,
  getCachedSistemaConfig,
  invalidateMenuCache,
  invalidateSistemaConfigCache,
  sendJsonWithEtag
} = require('../utils/cache');
const {
  isMigratableExternalImageUrl,
  uploadDataUriToBlobIfConfigured,
  uploadExternalUrlToBlobIfConfigured,
  deleteVercelBlobIfConfigured,
  getBase64MenuImageStats,
  migrarLoteImagensMenuParaBlob
} = require('../utils/blobMenu');

module.exports = (ctx) => {
  const {
    query,
    ensureDbInitialized,
    isAdmin,
    safePusherTrigger,
    isPostgres,
    getSqlMenuImagemExpr,
    normalizarUrlImagemMenu
  } = ctx;

  const router = express.Router();
  const buildImgExpr = getSqlMenuImagemExpr || ((col = 'imagem', idCol = 'id') => `CASE WHEN ${col} LIKE 'data:%' THEN ('/api/menu/' || CAST(${idCol} AS TEXT) || '/imagem/' || CAST(LENGTH(${col}) AS TEXT)) ELSE ${col} END`);

  async function resolverImagemParaBlob(imagemVal, { itemId = null, nome = '' } = {}) {
    if (typeof imagemVal !== 'string') return imagemVal;
    const trimmed = imagemVal.trim();
    if (trimmed.startsWith('data:image/')) {
      const uploaded = await uploadDataUriToBlobIfConfigured(trimmed, {
        itemId,
        nome,
        blobPut: ctx.blobPut || null
      });
      return uploaded.url;
    }
    if (isMigratableExternalImageUrl(trimmed) && (process.env.BLOB_READ_WRITE_TOKEN || typeof ctx.blobPut === 'function')) {
      try {
        const uploaded = await uploadExternalUrlToBlobIfConfigured(trimmed, {
          itemId,
          nome,
          blobPut: ctx.blobPut || null,
          fetchImpl: ctx.fetchImpl || null
        });
        if (uploaded.migrated && uploaded.url) return uploaded.url;
      } catch (errExt) {
        console.warn('⚠️ Falha ao espelhar imagem externa para Vercel Blob (mantendo URL original):', errExt.message);
      }
    }
    return imagemVal;
  }

  // GET /api/menu
  router.get('/', ensureDbInitialized, async (req, res) => {
    try {
      const { admin, garcom, delivery } = req.query;
      const variant = admin === 'true' ? 'admin' : (garcom === 'true' ? 'garcom' : (delivery === 'true' ? 'delivery' : 'public'));
      const cacheKey = `menu:${variant}`;
      const bypassCache = req.query.fresh === '1';

      let baseMenu = !bypassCache ? menuCache.get(cacheKey) : undefined;
      if (baseMenu === undefined) {
        const imgExpr = buildImgExpr('imagem', 'id');
        let querySql = `SELECT id, nome, categoria, preco, preco_original, descricao, ${imgExpr} AS imagem, estoque, validade, enviar_cozinha, enviar_churrasco, visivel, visivel_delivery, em_promocao, unidade, preco_custo FROM menu`;

        if (admin !== 'true') {
          const visivelValue = isPostgres ? 'TRUE' : '1';
          if (garcom === 'true') {
            querySql += ` WHERE visivel = ${visivelValue}`;
          } else if (delivery === 'true') {
            querySql += ` WHERE visivel = ${visivelValue} AND (visivel_delivery IS NULL OR visivel_delivery = ${visivelValue}) AND (estoque = -1 OR (estoque IS NOT NULL AND estoque > 0))`;
          } else {
            querySql += ` WHERE visivel = ${visivelValue} AND (estoque = -1 OR (estoque IS NOT NULL AND estoque > 0))`;
          }
        }

        querySql += ' ORDER BY categoria ASC, nome ASC';

        const menuRes = await query(querySql);
        let menu = menuRes.rows;

        if (admin !== 'true' && garcom !== 'true') {
          menu = menu.filter(item => {
            const est = parseInt(item.estoque);
            const okEstoque = (est === -1 || est > 0);
            if (!item.visivel || !okEstoque) return false;
            if (delivery === 'true') {
              return item.visivel_delivery === undefined || item.visivel_delivery === null || item.visivel_delivery === true || item.visivel_delivery === 1 || item.visivel_delivery === 'true';
            }
            return true;
          });
        }

        let ordem = null;
        if (ctx.cachedOrdemCategorias) {
          ordem = ctx.cachedOrdemCategorias;
        } else {
          const rawOrdem = await getCachedSistemaConfig(query, 'ordem_categorias', 60);
          if (rawOrdem) {
            try {
              ordem = JSON.parse(rawOrdem).map(c => c.trim().toUpperCase());
              ctx.cachedOrdemCategorias = ordem;
            } catch (e) {
              console.error("Erro ao fazer parse de ordem_categorias:", e.message);
            }
          }
        }

        if (ordem && ordem.length > 0) {
          menu.sort((a, b) => {
            const catA = (a.categoria || '').trim().toUpperCase();
            const catB = (b.categoria || '').trim().toUpperCase();
            const indexA = ordem.indexOf(catA);
            const indexB = ordem.indexOf(catB);
            if (indexA !== -1 && indexB !== -1) {
              if (indexA !== indexB) return indexA - indexB;
            } else if (indexA !== -1) {
              return -1;
            } else if (indexB !== -1) {
              return 1;
            } else {
              const comp = catA.localeCompare(catB);
              if (comp !== 0) return comp;
            }
            return (a.nome || '').localeCompare(b.nome || '');
          });
        }

        baseMenu = menu;
        menuCache.set(cacheKey, baseMenu, admin === 'true' ? 5 : 30);
      }

      const menuResponse = baseMenu.map(r => ({ ...r }));
      if (typeof normalizarUrlImagemMenu === 'function') {
        menuResponse.forEach(item => normalizarUrlImagemMenu(item, req, 'imagem'));
      }

      return sendJsonWithEtag(req, res, menuResponse, {
        cacheControl: admin === 'true' ? 'private, no-cache' : 'private, max-age=15, must-revalidate'
      });
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  // GET /api/menu/imagens-base64-status - Diagnóstico leve de imagens Base64 pendentes no banco
  router.get('/imagens-base64-status', ensureDbInitialized, isAdmin, async (req, res) => {
    try {
      const stats = await getBase64MenuImageStats(query);
      res.json(stats);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // POST /api/menu/migrar-imagens-blob - Migra lote de imagens Base64 e/ou externas (ex.: postimg.cc) para o Vercel Blob
  router.post('/migrar-imagens-blob', ensureDbInitialized, isAdmin, async (req, res) => {
    const body = req.body || {};
    const dryRun = Boolean(body.dryRun || req.query.dryRun === '1' || req.query.dryRun === 'true');
    const incluirExternas = Boolean(body.incluirExternas || req.query.incluirExternas === '1' || req.query.incluirExternas === 'true');
    const modo = body.modo || req.query.modo || null;
    const limit = body.limit || req.query.limit || ((modo === 'externas' || modo === 'todas' || incluirExternas) ? 5 : 10);
    const afterId = body.afterId || req.query.afterId || 0;

    if (!dryRun && !process.env.BLOB_READ_WRITE_TOKEN && typeof ctx.blobPut !== 'function') {
      return res.status(400).json({
        success: false,
        error: 'BLOB_READ_WRITE_TOKEN não configurado no servidor.'
      });
    }

    try {
      const result = await migrarLoteImagensMenuParaBlob({
        queryFn: query,
        blobPut: ctx.blobPut || null,
        fetchImpl: ctx.fetchImpl || null,
        limit,
        afterId,
        incluirExternas,
        modo,
        dryRun
      });
      if (result.migrados > 0 && !dryRun && typeof safePusherTrigger === 'function') {
        await safePusherTrigger('garconnexpress', 'menu-atualizado', {});
      }
      res.json(result);
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // GET /api/menu/:id/imagem (e /:id/imagem/:v) - Proxy cacheado para imagens Base64 salvas no banco, evitando Egress repetido
  router.get(['/:id/imagem', '/:id/imagem/:v'], ensureDbInitialized, async (req, res) => {
    try {
      const cacheKey = `img:${req.params.id}:${req.params.v || 'latest'}`;
      let entry = menuImgBufferCache.get(cacheKey);

      if (!entry) {
        const result = await query('SELECT imagem FROM menu WHERE id = ?', [req.params.id]);
        const img = result.rows && result.rows[0] ? result.rows[0].imagem : null;
        if (!img || typeof img !== 'string') return res.status(404).end();

        const trimmed = img.trim();
        if (trimmed.startsWith('data:')) {
          const match = trimmed.match(/^data:([^;]+);base64,(.+)$/s);
          if (!match) return res.status(404).end();
          const mimeType = (match[1] || 'image/jpeg').trim();
          const buffer = Buffer.from(match[2], 'base64');
          const etag = `"${crypto.createHash('sha1').update(buffer).digest('base64url')}"`;
          entry = { buffer, mimeType, redirectUrl: null, etag };
        } else if (/^https?:\/\//i.test(trimmed) && !/\/api\/menu\/\d+\/imagem(?:\/[^/?#]*)?(?:\?.*)?$/i.test(trimmed)) {
          entry = { buffer: null, mimeType: null, redirectUrl: trimmed, etag: null };
        } else {
          return res.status(404).end();
        }

        try {
          menuImgBufferCache.set(cacheKey, entry, 3600);
        } catch (eCache) {
          try {
            const firstKey = menuImgBufferCache.keys()[0];
            if (firstKey) menuImgBufferCache.del(firstKey);
            menuImgBufferCache.set(cacheKey, entry, 3600);
          } catch (_) {}
        }
      }

      if (entry.redirectUrl) {
        res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
        return res.redirect(302, entry.redirectUrl);
      }

      const cacheControl = req.params.v
        ? 'public, max-age=86400, s-maxage=604800, immutable, stale-while-revalidate=604800'
        : 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=604800';

      if (entry.etag) {
        res.setHeader('ETag', entry.etag);
        const ifNoneMatch = req.headers['if-none-match'];
        if (ifNoneMatch && (ifNoneMatch === entry.etag || String(ifNoneMatch).split(',').map(s => s.trim()).includes(entry.etag))) {
          res.setHeader('Cache-Control', cacheControl);
          return res.status(304).end();
        }
      }

      res.setHeader('Content-Type', entry.mimeType);
      res.setHeader('Cache-Control', cacheControl);
      return res.send(entry.buffer);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // GET /api/menu/:id/ficha-tecnica
  router.get('/:id/ficha-tecnica', isAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      const ficha = (await query(
        `SELECT ft.id, ft.ingrediente_id, ft.quantidade, ft.unidade,
                m.nome AS ingrediente_nome, m.estoque AS ingrediente_estoque, m.unidade AS ingrediente_unidade
         FROM ficha_tecnica ft
         JOIN menu m ON ft.ingrediente_id = m.id
         WHERE ft.menu_id = ?`,
        [id]
      )).rows;
      res.json(ficha);
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  // POST /api/menu/:id/ficha-tecnica
  router.post('/:id/ficha-tecnica', isAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      const { itens } = req.body;
      await query('DELETE FROM ficha_tecnica WHERE menu_id = ?', [id]);
      if (Array.isArray(itens) && itens.length > 0) {
        for (const item of itens) {
          const ingredienteId = parseInt(item.ingrediente_id);
          const quantidade = parseFloat(item.quantidade);
          const unidade = item.unidade || 'un';
          if (!ingredienteId || isNaN(quantidade) || quantidade <= 0) continue;
          await query('INSERT INTO ficha_tecnica (menu_id, ingrediente_id, quantidade, unidade) VALUES (?, ?, ?, ?)', [id, ingredienteId, quantidade, unidade]);
        }
      }
      res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  // DELETE /api/menu/categoria/:categoria
  router.delete('/categoria/:categoria', isAdmin, async (req, res) => {
    const { categoria } = req.params;
    try {
      const oldImgsRes = await query(
        "SELECT imagem FROM menu WHERE UPPER(categoria) = UPPER(?) AND imagem LIKE '%vercel-storage.com%'",
        [categoria]
      ).catch(() => ({ rows: [] }));
      await query('DELETE FROM menu WHERE UPPER(categoria) = UPPER(?)', [categoria]);
      for (const row of (oldImgsRes.rows || [])) {
        await deleteVercelBlobIfConfigured(row.imagem, { blobDel: ctx.blobDel || null });
      }
      invalidateMenuCache(req.params.id || null);
      await safePusherTrigger('garconnexpress', 'menu-atualizado', {});
      res.json({ success: true });
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  // PUT /api/menu/categoria/:categoria
  router.put('/categoria/:categoria', isAdmin, async (req, res) => {
    const { categoria } = req.params;
    const { novoNome } = req.body;
    if (!novoNome) return res.status(400).json({ error: 'Novo nome é obrigatório' });
    const nomeLimpo = novoNome.trim();
    try {
      await query('UPDATE menu SET categoria = ? WHERE UPPER(categoria) = UPPER(?)', [nomeLimpo, categoria]);

      const configRes = await query("SELECT valor FROM sistema_config WHERE chave = 'categorias_cozinha'");
      if (configRes.rows.length > 0 && configRes.rows[0].valor) {
        let categoriasCozinha = JSON.parse(configRes.rows[0].valor);
        let alterouConfig = false;
        categoriasCozinha = categoriasCozinha.map(cat => {
          if (cat.toUpperCase() === categoria.toUpperCase()) { alterouConfig = true; return nomeLimpo; }
          return cat;
        });
        if (alterouConfig) {
          const novoValorConfig = JSON.stringify(categoriasCozinha);
          if (isPostgres) {
            await query("UPDATE sistema_config SET valor = ? WHERE chave = 'categorias_cozinha'", [novoValorConfig]);
          } else {
            await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES ('categorias_cozinha', ?)", [novoValorConfig]);
          }
        }
      }

      const configResChurr = await query("SELECT valor FROM sistema_config WHERE chave = 'categorias_churrasco'");
      if (configResChurr.rows.length > 0 && configResChurr.rows[0].valor) {
        let categoriasChurrasco = JSON.parse(configResChurr.rows[0].valor);
        let alterouConfigChurr = false;
        categoriasChurrasco = categoriasChurrasco.map(cat => {
          if (cat.toUpperCase() === categoria.toUpperCase()) { alterouConfigChurr = true; return nomeLimpo; }
          return cat;
        });
        if (alterouConfigChurr) {
          const novoValorConfig = JSON.stringify(categoriasChurrasco);
          if (isPostgres) {
            await query("UPDATE sistema_config SET valor = ? WHERE chave = 'categorias_churrasco'", [novoValorConfig]);
          } else {
            await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES ('categorias_churrasco', ?)", [novoValorConfig]);
          }
        }
      }

      invalidateMenuCache(req.params.id || null);
      invalidateSistemaConfigCache('categorias_cozinha', 'categorias_churrasco');
      await safePusherTrigger('garconnexpress', 'menu-atualizado', {});
      res.json({ success: true });
    } catch (error) {
      console.error('Erro ao renomear categoria:', error);
      res.status(500).json({ error: error.message });
    }
  });

  // PUT /api/menu/:id
  router.put('/:id', isAdmin, async (req, res) => {
    const { nome, categoria, preco, preco_original, descricao, imagem, estoque, validade, enviar_cozinha, enviar_churrasco, visivel, visivel_delivery, em_promocao, unidade, preco_custo } = req.body;
    const valPreco = parseFloat(preco) || 0;
    const valPrecoOriginal = parseFloat(preco_original) || 0;
    const custo = parseFloat(preco_custo) || 0;
    if (valPreco < 0 || valPrecoOriginal < 0 || custo < 0) return res.status(400).json({ error: 'Preço, preço original ou custo não podem ser negativos.' });
    const dataValidade = validade && validade.trim() !== "" ? validade : null;
    const envCozinha = enviar_cozinha !== undefined && enviar_cozinha !== null ? (isPostgres ? enviar_cozinha : (enviar_cozinha ? 1 : 0)) : null;
    const envChurrasco = enviar_churrasco !== undefined && enviar_churrasco !== null ? (isPostgres ? enviar_churrasco : (enviar_churrasco ? 1 : 0)) : null;
    const isVisivel = visivel !== undefined ? (isPostgres ? visivel : (visivel ? 1 : 0)) : (isPostgres ? true : 1);
    const isVisivelDelivery = visivel_delivery !== undefined ? (isPostgres ? visivel_delivery : (visivel_delivery ? 1 : 0)) : (isPostgres ? true : 1);
    const emPromocao = em_promocao !== undefined ? (isPostgres ? em_promocao : (em_promocao ? 1 : 0)) : (isPostgres ? false : 0);
    const und = unidade || 'un';
    const idEscaped = String(req.params.id || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const proxyImgRegex = new RegExp(`(?:^|/)api/menu/${idEscaped}/imagem(?:/[^/?#]*)?(?:\\?.*)?$`, 'i');
    const preservarImagemExistente = typeof imagem === 'string' && proxyImgRegex.test(imagem.trim());
    let imagemFinal = imagem;
    let imagemAnterior = null;
    try {
      if (!preservarImagemExistente) {
        const oldRowRes = await query('SELECT imagem FROM menu WHERE id = ?', [req.params.id]).catch(() => ({ rows: [] }));
        imagemAnterior = oldRowRes.rows && oldRowRes.rows[0] ? oldRowRes.rows[0].imagem : null;
        imagemFinal = await resolverImagemParaBlob(imagemFinal, { itemId: req.params.id, nome });
      }
      const updateSql = preservarImagemExistente
        ? 'UPDATE menu SET nome = ?, categoria = ?, preco = ?, preco_original = ?, descricao = ?, estoque = ?, validade = ?, enviar_cozinha = ?, enviar_churrasco = ?, visivel = ?, visivel_delivery = ?, em_promocao = ?, unidade = ?, preco_custo = ? WHERE id = ?'
        : 'UPDATE menu SET nome = ?, categoria = ?, preco = ?, preco_original = ?, descricao = ?, imagem = ?, estoque = ?, validade = ?, enviar_cozinha = ?, enviar_churrasco = ?, visivel = ?, visivel_delivery = ?, em_promocao = ?, unidade = ?, preco_custo = ? WHERE id = ?';
      const updateParams = preservarImagemExistente
        ? [nome, categoria, valPreco, valPrecoOriginal, descricao, estoque, dataValidade, envCozinha, envChurrasco, isVisivel, isVisivelDelivery, emPromocao, und, custo, req.params.id]
        : [nome, categoria, valPreco, valPrecoOriginal, descricao, imagemFinal, estoque, dataValidade, envCozinha, envChurrasco, isVisivel, isVisivelDelivery, emPromocao, und, custo, req.params.id];
      try {
        await query(updateSql, updateParams);
      } catch (errCol) {
        if (errCol.message && (errCol.message.includes('enviar_churrasco') || errCol.message.includes('visivel_delivery') || errCol.message.includes('no column'))) {
          try {
            if (isPostgres) {
              await query("ALTER TABLE menu ADD COLUMN IF NOT EXISTS enviar_churrasco BOOLEAN DEFAULT FALSE;");
              await query("ALTER TABLE menu ADD COLUMN IF NOT EXISTS visivel_delivery BOOLEAN DEFAULT TRUE;");
            } else {
              try { await query("ALTER TABLE menu ADD COLUMN enviar_churrasco BOOLEAN DEFAULT FALSE;"); } catch(e){}
              try { await query("ALTER TABLE menu ADD COLUMN visivel_delivery BOOLEAN DEFAULT 1;"); } catch(e){}
            }
          } catch(e){}
          await query(updateSql, updateParams);
        } else {
          throw errCol;
        }
      }
      if (!preservarImagemExistente && imagemAnterior && imagemAnterior !== imagemFinal) {
        await deleteVercelBlobIfConfigured(imagemAnterior, { blobDel: ctx.blobDel || null });
      }
      invalidateMenuCache(req.params.id || null);
      await safePusherTrigger('garconnexpress', 'menu-atualizado', {});
      res.json({ success: true, imagem: !preservarImagemExistente ? imagemFinal : undefined });
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  // POST /api/menu
  router.post('/', isAdmin, async (req, res) => {
    const { nome, categoria, preco, preco_original, descricao, imagem, estoque, validade, enviar_cozinha, enviar_churrasco, visivel, visivel_delivery, em_promocao, unidade, preco_custo } = req.body;
    const valPreco = parseFloat(preco) || 0;
    const valPrecoOriginal = parseFloat(preco_original) || 0;
    const custo = parseFloat(preco_custo) || 0;
    if (valPreco < 0 || valPrecoOriginal < 0 || custo < 0) return res.status(400).json({ error: 'Preço, preço original ou custo não podem ser negativos.' });
    const envCozinha = enviar_cozinha !== undefined && enviar_cozinha !== null ? (isPostgres ? enviar_cozinha : (enviar_cozinha ? 1 : 0)) : null;
    const envChurrasco = enviar_churrasco !== undefined && enviar_churrasco !== null ? (isPostgres ? enviar_churrasco : (enviar_churrasco ? 1 : 0)) : null;
    const isVisivel = visivel !== undefined ? (isPostgres ? visivel : (visivel ? 1 : 0)) : (isPostgres ? true : 1);
    const isVisivelDelivery = visivel_delivery !== undefined ? (isPostgres ? visivel_delivery : (visivel_delivery ? 1 : 0)) : (isPostgres ? true : 1);
    const emPromocao = em_promocao !== undefined ? (isPostgres ? em_promocao : (em_promocao ? 1 : 0)) : (isPostgres ? false : 0);
    const und = unidade || 'un';
    try {
      let imagemFinal = await resolverImagemParaBlob(imagem, { nome });
      let newId = null;
      const doInsert = async () => {
        if (isPostgres) {
          const result = await query('INSERT INTO menu (nome, categoria, preco, preco_original, descricao, imagem, estoque, validade, enviar_cozinha, enviar_churrasco, visivel, visivel_delivery, em_promocao, unidade, preco_custo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id', [nome, categoria, valPreco, valPrecoOriginal, descricao, imagemFinal, estoque || -1, validade || null, envCozinha, envChurrasco, isVisivel, isVisivelDelivery, emPromocao, und, custo]);
          return result.rows && result.rows[0] ? result.rows[0].id : null;
        } else {
          const result = await query('INSERT INTO menu (nome, categoria, preco, preco_original, descricao, imagem, estoque, validade, enviar_cozinha, enviar_churrasco, visivel, visivel_delivery, em_promocao, unidade, preco_custo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [nome, categoria, valPreco, valPrecoOriginal, descricao, imagemFinal, estoque || -1, validade || null, envCozinha, envChurrasco, isVisivel, isVisivelDelivery, emPromocao, und, custo]);
          return result.lastInsertRowid || result.lastID || null;
        }
      };

      try {
        newId = await doInsert();
      } catch (errCol) {
        if (errCol.message && (errCol.message.includes('enviar_churrasco') || errCol.message.includes('visivel_delivery') || errCol.message.includes('no column'))) {
          try {
            if (isPostgres) {
              await query("ALTER TABLE menu ADD COLUMN IF NOT EXISTS enviar_churrasco BOOLEAN DEFAULT FALSE;");
              await query("ALTER TABLE menu ADD COLUMN IF NOT EXISTS visivel_delivery BOOLEAN DEFAULT TRUE;");
            } else {
              try { await query("ALTER TABLE menu ADD COLUMN enviar_churrasco BOOLEAN DEFAULT FALSE;"); } catch(e){}
              try { await query("ALTER TABLE menu ADD COLUMN visivel_delivery BOOLEAN DEFAULT 1;"); } catch(e){}
            }
          } catch(e){}
          newId = await doInsert();
        } else {
          throw errCol;
        }
      }

      invalidateMenuCache(req.params.id || null);
      await safePusherTrigger('garconnexpress', 'menu-atualizado', {});
      res.json({ success: true, id: newId });
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  // DELETE /api/menu/:id
  router.delete('/:id', isAdmin, async (req, res) => {
    try {
      const oldRowRes = await query('SELECT imagem FROM menu WHERE id = ?', [req.params.id]).catch(() => ({ rows: [] }));
      const oldImg = oldRowRes.rows && oldRowRes.rows[0] ? oldRowRes.rows[0].imagem : null;
      await query('DELETE FROM menu WHERE id = ?', [req.params.id]);
      if (oldImg) {
        await deleteVercelBlobIfConfigured(oldImg, { blobDel: ctx.blobDel || null });
      }
      invalidateMenuCache(req.params.id || null);
      await safePusherTrigger('garconnexpress', 'menu-atualizado', {});
      res.json({ success: true });
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  return router;
};
