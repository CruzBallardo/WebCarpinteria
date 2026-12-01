(() => {
    'use strict';

    const tbody = document.getElementById('tbodyFacturas');
    if (!tbody) return;

    const $ = id => document.getElementById(id);
    const filtroEl = $('filtroFacturas');
    const modalEl = $('modalFactura');      // puede no existir si el HTML del modal se perdió en el rediseño
    const detalleEl = $('facDetalle');
    const raiz = $('facturacion') || document;

    const BUCKET_TICKETS = 'tickets';
    const BUCKET_EMITIDAS = 'facturas-emitidas';
    const MAX_BYTES = 5 * 1024 * 1024;
    const URL_SAT = 'https://cfdiau.sat.gob.mx/nidp/wsfed/ep?id=SATUPCFDiCon&sid=0&option=credential&sid=0';

    const ESTADOS = {
        pendiente:  { txt: 'Pendiente',  cls: 'text-bg-warning' },
        en_proceso: { txt: 'En proceso', cls: 'text-bg-primary' },
        finalizada: { txt: 'Finalizada', cls: 'text-bg-success' }
    };

    let facturas = [];
    let abierta = null; // id de la solicitud abierta en el modal
    let modal = null;

    // El modal se crea solo cuando se necesita (así un modal faltante no tumba todo el script)
    const getModal = () => modal || (modal = bootstrap.Modal.getOrCreateInstance(modalEl));

    // Ejecuta un paso "decorativo": si falla, lo avisa en consola pero no bloquea la tabla
    const seguro = (nombre, fn) => {
        try { fn(); } catch (err) { console.error(`[facturación] ${nombre}:`, err); }
    };

    if (!filtroEl) {
        tbody.innerHTML = '<tr><td colspan="6" class="text-center text-danger py-5">Falta el selector #filtroFacturas en el HTML.</td></tr>';
        return;
    }

    // Al abrir el apartado solo se ven las pendientes (las tarjetas cambian el filtro)
    const FILTRO_INICIAL = 'pendiente';
    filtroEl.value = FILTRO_INICIAL;

    // ====== UTILIDADES ======
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const folio = f => String(f.id ?? '').slice(0, 8).toUpperCase();
    const fechaHora = iso => iso ? new Date(iso).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
    const fechaSola = iso => {                       // 'YYYY-MM-DD' sin desfase de zona horaria
        if (!iso) return '—';
        const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
        return new Date(y, m - 1, d).toLocaleDateString('es-MX', { dateStyle: 'medium' });
    };
    const badge = e => {
        const s = ESTADOS[e] || { txt: e || 'Sin estado', cls: 'text-bg-secondary' };
        return `<span class="badge ${s.cls}">${s.txt}</span>`;
    };

    /* ==========================================================
       BARRA DE BÚSQUEDA, FILTROS, ORDEN Y PAGINACIÓN
       (trabaja sobre `facturas`; no modifica los datos originales)
       ========================================================== */
    const conBarra = !!$('facBuscar');   // si aún no pegaste el HTML nuevo, la tabla funciona como antes

    const OPCIONES = {
        fecha: [
            ['todas', 'Todas las fechas'],
            ['hoy', 'Hoy'],
            ['ayer', 'Ayer'],
            ['7d', 'Últimos 7 días', '7 días'],
            ['30d', 'Últimos 30 días', '30 días'],
            ['mes', 'Este mes'],
            ['mesAnt', 'Mes anterior', 'Mes ant.'],
            ['anio', 'Este año'],
            ['anioAnt', 'Año anterior', 'Año ant.'],
            ['custom', 'Fecha personalizada', 'Personalizada'],
        ],
        orden: [
            ['recientes', 'Más recientes'],
            ['antiguas', 'Más antiguas'],
            ['az', 'Cliente A–Z', 'A–Z'],
            ['za', 'Cliente Z–A', 'Z–A'],
        ],
    };

    const estadoInicial = () => ({ q: '', fecha: 'todas', desde: '', hasta: '', orden: 'recientes' });
    let st = estadoInicial();
    let pagina = 1, porPagina = 10;

    const quitarAcentos = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const plural = (n, s, p) => `${n} ${n === 1 ? s : p}`;

    const aFecha = v => {
        if (!v) return null;
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v));
        const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(v);
        return isNaN(d.getTime()) ? null : d;
    };
    const inicioDia = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const sumarDias = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

    // Devuelve [inicio, fin) o null. En "custom" cualquiera de los extremos puede faltar.
    function rangoFecha(clave, ahora, desde, hasta) {
        const hoy = inicioDia(ahora), y = ahora.getFullYear(), m = ahora.getMonth();
        switch (clave) {
            case 'hoy': return [hoy, sumarDias(hoy, 1)];
            case 'ayer': return [sumarDias(hoy, -1), hoy];
            case '7d': return [sumarDias(hoy, -6), sumarDias(hoy, 1)];
            case '30d': return [sumarDias(hoy, -29), sumarDias(hoy, 1)];
            case 'mes': return [new Date(y, m, 1), new Date(y, m + 1, 1)];
            case 'mesAnt': return [new Date(y, m - 1, 1), new Date(y, m, 1)];
            case 'anio': return [new Date(y, 0, 1), new Date(y + 1, 0, 1)];
            case 'anioAnt': return [new Date(y - 1, 0, 1), new Date(y, 0, 1)];
            case 'custom': {
                let a = aFecha(desde), b = aFecha(hasta);
                if (a && b && a > b) [a, b] = [b, a];
                return [a, b ? sumarDias(b, 1) : null];
            }
            default: return null;
        }
    }

    function numerosPagina(actual, total) {
        const set = new Set([1, total, actual - 1, actual, actual + 1]);
        const arr = [...set].filter(n => n >= 1 && n <= total).sort((a, b) => a - b);
        const out = [];
        arr.forEach((n, i) => { if (i && n - arr[i - 1] > 1) out.push('…'); out.push(n); });
        return out;
    }

    const hayFiltrosExtra = () => !!quitarAcentos(st.q) || st.fecha !== 'todas';

    // Aplica estado (tu selector) + búsqueda + fecha, y después el orden
    function listaFiltrada() {
        const palabras = quitarAcentos(st.q).split(/\s+/).filter(Boolean);   // cada palabra debe aparecer, en cualquier orden
        const rango = rangoFecha(st.fecha, new Date(), st.desde, st.hasta);
        const usaRango = rango && (rango[0] || rango[1]);
        const fl = filtroEl.value;
        const orig = new Map(facturas.map((f, i) => [f, i]));

        const lista = facturas.filter(f => {
            if (fl !== 'todas' && f.estado !== fl) return false;
            if (palabras.length) {
                const texto = quitarAcentos([folio(f), f.razon_social, f.rfc, f.ticket, f.correo].join(' '));
                if (!palabras.every(w => texto.includes(w))) return false;
            }
            if (usaRango) {
                const d = aFecha(f.created_at);
                if (!d) return false;
                if (rango[0] && d < rango[0]) return false;
                if (rango[1] && d >= rango[1]) return false;
            }
            return true;
        });

        const t = f => { const d = aFecha(f.created_at); return d ? d.getTime() : 0; };
        const nombre = f => quitarAcentos(f.razon_social);
        const porOrig = (a, b) => orig.get(a) - orig.get(b);
        switch (st.orden) {
            case 'antiguas': lista.sort((a, b) => t(a) - t(b) || porOrig(a, b)); break;
            case 'az': lista.sort((a, b) => nombre(a).localeCompare(nombre(b), 'es') || porOrig(a, b)); break;
            case 'za': lista.sort((a, b) => nombre(b).localeCompare(nombre(a), 'es') || porOrig(a, b)); break;
            default: lista.sort((a, b) => t(b) - t(a) || porOrig(a, b));
        }
        return lista;
    }

    // Tarjetas: se cuentan con TODAS las solicitudes (no cambian con búsqueda, fecha ni selector)
    function pintarTarjetas() {
        if (!$('facStatPendiente')) return;
        const pend = facturas.filter(f => f.estado === 'pendiente').length;
        const proc = facturas.filter(f => f.estado === 'en_proceso').length;
        const fin = facturas.filter(f => f.estado === 'finalizada').length;
        const total = facturas.length;
        const pct = n => (total ? `${Math.round((n / total) * 100)}% del total` : '\u00a0');
        const set = (id, valor, nota) => {
            const el = $(id);
            if (!el) return;                         // si falta una tarjeta en el HTML, no truena la tabla
            el.classList.remove('sk');
            el.textContent = valor;
            const notaEl = $(id + 'Nota');
            if (notaEl) notaEl.textContent = nota;
        };
        set('facStatPendiente', pend, pct(pend));
        set('facStatProceso', proc, pct(proc));
        set('facStatFinalizada', fin, pct(fin));
        set('facStatTotal', total, total ? `${pend + proc} por atender` : 'Sin solicitudes');
    }

    function tarjetasSinDatos() {
        ['facStatPendiente', 'facStatProceso', 'facStatFinalizada', 'facStatTotal'].forEach(id => {
            const el = $(id);
            if (!el) return;
            el.classList.remove('sk');
            el.textContent = '—';
            const notaEl = $(id + 'Nota');
            if (notaEl) notaEl.textContent = '\u00a0';
        });
    }

    // Resalta la tarjeta que corresponde al filtro de estado actual
    function marcarTarjetaActiva() {
        raiz.querySelectorAll('.fac-stat[data-fac-filtro]').forEach(el => {
            const activa = el.dataset.facFiltro === filtroEl.value;
            el.classList.toggle('activa', activa);
            el.setAttribute('aria-pressed', activa ? 'true' : 'false');
        });
    }

    function pintarControles() {
        if (!conBarra) return;
        document.querySelectorAll('[data-fac-dd]').forEach(dd => {
            const key = dd.dataset.facDd, def = estadoInicial()[key];
            dd.querySelectorAll('.dropdown-item').forEach(it => it.classList.toggle('selected', it.dataset.valor === st[key]));
            const op = OPCIONES[key].find(o => o[0] === st[key]);
            const pill = dd.querySelector('.fac-dd-valor');
            const activo = st[key] !== def;
            if (pill) {
                pill.hidden = !activo;
                pill.textContent = activo && op ? (op[2] || op[1]) : '';
            }
            dd.querySelector('.btn').classList.toggle('activo', activo);
        });
        if ($('facFechaCustom')) $('facFechaCustom').hidden = st.fecha !== 'custom';
        if ($('facLimpiar')) $('facLimpiar').disabled = JSON.stringify(st) === JSON.stringify(estadoInicial()) && filtroEl.value === FILTRO_INICIAL;
    }

    function ocultarPie() {
        if (!conBarra) return;
        if ($('facPie')) $('facPie').hidden = true;
        if ($('facResumen')) $('facResumen').textContent = '';
    }

    function pintarPie(total, paginas, ini, cuantas) {
        if (!conBarra) return;
        const resumen = $('facResumen'), pie = $('facPie');
        if (resumen) {
            resumen.textContent = total === facturas.length
                ? plural(total, 'solicitud', 'solicitudes')
                : `${plural(total, 'solicitud encontrada', 'solicitudes encontradas')} de ${facturas.length}`;
        }
        if (!pie) return;
        pie.hidden = total === 0;
        if (pie.hidden) return;
        $('facInfo').textContent = `Mostrando ${ini + 1}–${ini + cuantas} de ${plural(total, 'solicitud', 'solicitudes')} · Página ${pagina} de ${paginas}`;
        $('facPorPagina').value = String(porPagina);

        const ul = $('facPaginacion');
        if (paginas <= 1) { ul.innerHTML = ''; return; }
        const item = (html, p, { activo = false, deshabilitado = false, label = '' } = {}) =>
            `<li class="page-item${activo ? ' active' : ''}${deshabilitado ? ' disabled' : ''}"><button type="button" class="page-link" ${p ? `data-pagina="${p}"` : 'tabindex="-1"'} ${label ? `aria-label="${label}"` : ''} ${activo ? 'aria-current="page"' : ''}>${html}</button></li>`;
        ul.innerHTML =
            item('<i class="fa-solid fa-chevron-left"></i>', pagina - 1, { deshabilitado: pagina === 1, label: 'Página anterior' }) +
            numerosPagina(pagina, paginas).map(n => (n === '…' ? item('…', 0, { deshabilitado: true }) : item(n, n, { activo: n === pagina }))).join('') +
            item('<i class="fa-solid fa-chevron-right"></i>', pagina + 1, { deshabilitado: pagina === paginas, label: 'Página siguiente' });
    }

    function limpiarFiltros() {
        st = estadoInicial();
        pagina = 1;
        $('facBuscar').value = '';
        if ($('facDesde')) $('facDesde').value = '';
        if ($('facHasta')) $('facHasta').value = '';
        filtroEl.value = FILTRO_INICIAL;
        render();
    }

    function construirBarra() {
        document.querySelectorAll('[data-fac-dd]').forEach(dd => {
            const key = dd.dataset.facDd;
            const cont = dd.querySelector('[data-fac-items]');
            if (!cont || !OPCIONES[key]) return;
            cont.innerHTML = OPCIONES[key]
                .map(([v, t]) => `<button type="button" class="dropdown-item" data-key="${key}" data-valor="${v}">${t}<i class="fa-solid fa-check"></i></button>`)
                .join('');
        });

        $('facBuscar').addEventListener('input', e => { st.q = e.target.value; pagina = 1; render(); });
        if ($('facPorPagina')) $('facPorPagina').addEventListener('change', e => { porPagina = Number(e.target.value) || 10; pagina = 1; render(); });

        const alCambiarFecha = () => {
            st.desde = $('facDesde').value;
            st.hasta = $('facHasta').value;
            $('facHasta').min = st.desde || '';
            $('facDesde').max = st.hasta || '';
            pagina = 1;
            render();
        };
        if ($('facDesde') && $('facHasta')) {
            $('facDesde').addEventListener('change', alCambiarFecha);
            $('facHasta').addEventListener('change', alCambiarFecha);
        }

        raiz.addEventListener('click', e => {
            const item = e.target.closest('.dropdown-item[data-key]');
            if (item) {
                st[item.dataset.key] = item.dataset.valor;
                pagina = 1;
                if (item.dataset.key === 'fecha' && item.dataset.valor !== 'custom') {
                    bootstrap.Dropdown.getOrCreateInstance(item.closest('[data-fac-dd]').querySelector('.btn')).hide();
                }
                render();
                if (item.dataset.valor === 'custom' && $('facDesde')) $('facDesde').focus();
                return;
            }
            if (e.target.closest('#facLimpiar') || e.target.closest('[data-fac="limpiar"]')) { limpiarFiltros(); return; }
            const pag = e.target.closest('[data-pagina]');
            if (pag) { pagina = Number(pag.dataset.pagina); render(); }
        });
    }

    // ====== CARGAR ======
    async function cargar() {
        tbody.innerHTML = '<tr><td colspan="6" class="text-center text-secondary py-5">Cargando…</td></tr>';
        seguro('ocultarPie', ocultarPie);

        try {
            if (typeof db === 'undefined') throw new Error('No se encontró la conexión a la base de datos (variable "db").');

            const { data, error } = await db
                .from('facturas').select('*').order('created_at', { ascending: false }).limit(500);
            if (error) throw error;

            facturas = data || [];
            render();
        } catch (err) {
            console.error('[facturación] cargar:', err);
            tbody.innerHTML = `<tr><td colspan="6" class="text-center text-danger py-5">No se pudieron cargar las solicitudes.<br><small>${esc(err && err.message ? err.message : err)}</small></td></tr>`;
            seguro('tarjetasSinDatos', tarjetasSinDatos);
        }
    }

    // ====== TABLA ======
    function render() {
        const pend = facturas.filter(f => f.estado === 'pendiente').length;
        const proc = facturas.filter(f => f.estado === 'en_proceso').length;
        if ($('statFacturas')) $('statFacturas').textContent = pend + proc;
        if ($('statFacturasDetalle')) $('statFacturasDetalle').textContent = `${pend} pendiente${pend === 1 ? '' : 's'} · ${proc} en proceso`;

        // Decoración: si algo de esto falla, la tabla se pinta de todos modos
        seguro('pintarTarjetas', pintarTarjetas);
        seguro('pintarControles', pintarControles);
        seguro('marcarTarjetaActiva', marcarTarjetaActiva);

        const fl = filtroEl.value;
        const filtradas = listaFiltrada();
        const total = filtradas.length;
        const tam = conBarra ? porPagina : Infinity;
        const paginas = Math.max(1, Math.ceil(total / tam));
        if (pagina > paginas) pagina = paginas;
        const ini = (pagina - 1) * (conBarra ? porPagina : 0);
        const lista = conBarra ? filtradas.slice(ini, ini + porPagina) : filtradas;

        if (!total) {
            if (conBarra && hayFiltrosExtra() && facturas.length) {
                tbody.innerHTML = '<tr><td colspan="6" class="text-center text-secondary py-5">Ninguna solicitud coincide con la búsqueda o los filtros.<br><button type="button" class="fac-link mt-2" data-fac="limpiar">Limpiar filtros</button></td></tr>';
            } else {
                const msg = { pendiente: 'No hay facturas pendientes.', en_proceso: 'No hay facturas en proceso.',
                              finalizada: 'Aún no hay facturas finalizadas.', todas: 'Aún no hay solicitudes de factura.' }[fl] || 'No hay solicitudes.';
                tbody.innerHTML = `<tr><td colspan="6" class="text-center text-secondary py-5">${msg}</td></tr>`;
            }
            seguro('pintarPie', () => {
                pintarPie(0, 1, 0, 0);
                if (conBarra && $('facResumen')) $('facResumen').textContent = facturas.length ? 'Sin resultados' : '';
            });
            return;
        }

        tbody.innerHTML = lista.map(f => `
            <tr>
                <td class="text-nowrap"><code>${folio(f)}</code></td>
                <td>
                    <div class="fw-semibold">${esc(f.razon_social)}</div>
                    <div class="small text-secondary">${esc(f.rfc)}</div>
                </td>
                <td>
                    <div>Ticket ${esc(f.ticket)}</div>
                    <div class="small text-secondary">${fechaSola(f.fecha_compra)}</div>
                </td>
                <td class="small text-nowrap">${fechaHora(f.created_at)}</td>
                <td>${badge(f.estado)}</td>
                <td class="text-nowrap">
                    <button class="btn btn-sm btn-outline-secondary" data-ver="${f.id}" title="Ver detalle">
                        <i class="fa-solid fa-eye"></i>
                    </button>
                    ${f.estado === 'pendiente' ? `
                    <button class="btn btn-sm btn-outline-primary" data-iniciar="${f.id}" title="Marcar en proceso">
                        <i class="fa-solid fa-play"></i>
                    </button>` : ''}
                </td>
            </tr>`).join('');

        seguro('pintarPie', () => pintarPie(total, paginas, ini, lista.length));
    }

    // ====== DETALLE ======
    const fila = (label, valor) => `
        <div class="d-flex justify-content-between align-items-center border-bottom py-2 gap-2">
            <div class="min-w-0">
                <div class="small text-secondary">${label}</div>
                <div class="fw-semibold text-break">${esc(valor)}</div>
            </div>
            <button type="button" class="btn btn-sm btn-outline-secondary flex-shrink-0" data-copy="${esc(valor)}" title="Copiar">
                <i class="fa-regular fa-copy"></i>
            </button>
        </div>`;

    const btnArchivo = (bucket, ruta, texto, icono) => `
        <button type="button" class="btn btn-sm btn-outline-secondary" data-bucket="${bucket}" data-path="${esc(ruta)}">
            <i class="${icono} me-1"></i> ${texto}
        </button>`;

    function panelGestion(f) {
        if (f.estado === 'pendiente') {
            return `
                <p class="text-secondary mb-3">Aún no has iniciado esta factura.</p>
                <button type="button" class="btn btn-primary btn-sm" data-accion="en_proceso">
                    <i class="fa-solid fa-play me-1"></i> Marcar en proceso
                </button>`;
        }

        if (f.estado === 'en_proceso') {
            const actual = (ruta, tipo) => ruta
                ? `<div class="form-text">Ya hay un ${tipo} cargado; si eliges otro, lo reemplazará.</div>` : '';
            return `
                <p class="text-secondary">Emite la factura en el portal del SAT con los datos de arriba y adjunta el resultado para finalizar.</p>
                <a href="${URL_SAT}" target="_blank" rel="noopener" class="btn btn-outline-secondary btn-sm mb-3">
                    <i class="fa-solid fa-arrow-up-right-from-square me-1"></i> Abrir portal del SAT
                </a>
                <div class="row g-3">
                    <div class="col-md-6">
                        <label for="facFilePdf" class="form-label small fw-semibold mb-1">Factura en PDF</label>
                        <input type="file" id="facFilePdf" class="form-control form-control-sm" accept=".pdf,application/pdf">
                        ${actual(f.factura_pdf, 'PDF')}
                    </div>
                    <div class="col-md-6">
                        <label for="facFileXml" class="form-label small fw-semibold mb-1">Factura en XML</label>
                        <input type="file" id="facFileXml" class="form-control form-control-sm" accept=".xml,text/xml,application/xml">
                        ${actual(f.factura_xml, 'XML')}
                    </div>
                </div>
                <div class="form-text mb-3">Adjunta al menos uno (PDF, XML o ambos) · máx. 5 MB cada uno.</div>
                <div id="facAlertaModal" class="alert alert-danger small py-2" role="alert" hidden></div>
                <div class="d-flex flex-wrap gap-2">
                    <button type="button" class="btn btn-outline-secondary btn-sm" data-accion="pendiente">
                        <i class="fa-solid fa-rotate-left me-1"></i> Regresar a pendiente
                    </button>
                    <button type="button" class="btn btn-success btn-sm" id="btnFinalizar" data-accion="finalizar">
                        <i class="fa-solid fa-check me-1"></i> Finalizar solicitud
                    </button>
                </div>`;
        }

        // finalizada
        const asunto = encodeURIComponent('Tu factura - Hermanos Barrientos');
        const cuerpo = encodeURIComponent(`Hola, te compartimos la factura correspondiente a tu compra (ticket ${f.ticket}).\n\nSaludos,\nHermanos Barrientos`);
        return `
            <p class="text-secondary mb-2">Finalizada el ${fechaHora(f.finalizada_at || f.created_at)}.</p>
            <div class="d-flex flex-wrap gap-2 mb-3">
                ${f.factura_pdf ? btnArchivo(BUCKET_EMITIDAS, f.factura_pdf, 'Ver PDF', 'fa-solid fa-file-pdf') : ''}
                ${f.factura_xml ? btnArchivo(BUCKET_EMITIDAS, f.factura_xml, 'Descargar XML', 'fa-solid fa-file-code') : ''}
            </div>
            <div class="d-flex flex-wrap gap-2">
                <a class="btn btn-outline-primary btn-sm" href="mailto:${esc(f.correo)}?subject=${asunto}&body=${cuerpo}">
                    <i class="fa-regular fa-envelope me-1"></i> Enviar por correo
                </a>
                <button type="button" class="btn btn-outline-warning btn-sm" data-accion="en_proceso" data-reabrir="1">
                    <i class="fa-solid fa-rotate-left me-1"></i> Reabrir
                </button>
            </div>
            <div class="form-text mt-2">El correo se abre sin adjuntos: descarga los archivos y adjúntalos antes de enviar.</div>`;
    }

    function pintarModal(f) {
        if (!detalleEl) return;
        detalleEl.innerHTML = `
            <div class="d-flex justify-content-between align-items-start mb-3">
                <div>
                    <h3 class="h5 fw-bold mb-0">Solicitud <code>${folio(f)}</code></h3>
                    <div class="small text-secondary">Recibida el ${fechaHora(f.created_at)}</div>
                </div>
                ${badge(f.estado)}
            </div>

            <div class="row g-3">
                <div class="col-md-5">
                    <div class="border rounded p-3 h-100">
                        <h4 class="h6 fw-semibold">Datos de compra</h4>
                        ${fila('Ticket / nota de venta', f.ticket)}
                        ${fila('Fecha de compra', fechaSola(f.fecha_compra))}
                        <div class="pt-3">
                            ${f.ticket_archivo
                                ? btnArchivo(BUCKET_TICKETS, f.ticket_archivo, 'Ver ticket adjunto', 'fa-solid fa-paperclip')
                                : '<span class="small text-secondary">El cliente no adjuntó ticket.</span>'}
                        </div>
                    </div>
                </div>
                <div class="col-md-7">
                    <div class="border rounded p-3 h-100">
                        <h4 class="h6 fw-semibold">Datos fiscales</h4>
                        ${fila('RFC', f.rfc)}
                        ${fila('Nombre o razón social', f.razon_social)}
                        ${fila('C.P. fiscal', f.cp_fiscal)}
                        ${fila('Régimen fiscal', f.regimen_fiscal)}
                        ${fila('Uso de CFDI', f.uso_cfdi)}
                        ${fila('Correo', f.correo)}
                    </div>
                </div>
            </div>

            <div class="border rounded p-3 mt-3">
                <h4 class="h6 fw-semibold">Gestión de la factura</h4>
                ${panelGestion(f)}
            </div>`;
    }

    function abrirDetalle(id) {
        const f = facturas.find(x => x.id === id);
        if (!f) return;
        if (!modalEl || !detalleEl) {
            alert('Falta el HTML del modal (#modalFactura y #facDetalle). Revisa que no se haya borrado al rediseñar la página.');
            return;
        }
        abierta = id;
        pintarModal(f);
        getModal().show();
    }

    // ====== ARCHIVOS (URLs firmadas: los buckets son privados) ======
    async function abrirArchivo(bucket, ruta) {
        const esXml = ruta.toLowerCase().endsWith('.xml');
        const w = esXml ? null : window.open('about:blank', '_blank');
        const { data, error } = await db.storage.from(bucket)
            .createSignedUrl(ruta, 120, esXml ? { download: true } : undefined);

        if (error || !data) {
            console.error(error);
            if (w) w.close();
            alert('No se pudo abrir el archivo.');
            return;
        }
        if (w) w.location.href = data.signedUrl;
        else window.location.href = data.signedUrl;
    }

    // ====== CAMBIOS DE ESTADO ======
    async function cambiarEstado(f, nuevo) {
        const cambios = { estado: nuevo };
        if (nuevo !== 'finalizada') cambios.finalizada_at = null;

        const { error } = await db.from('facturas').update(cambios).eq('id', f.id);
        if (error) {
            console.error(error);
            alert('No se pudo actualizar el estado. Intenta de nuevo.');
            return false;
        }
        Object.assign(f, cambios);
        render();
        if (abierta === f.id) pintarModal(f);
        return true;
    }

    async function subir(f, archivo, ext) {
        const ruta = `${f.id}/${Date.now()}-factura.${ext}`;
        const { error } = await db.storage.from(BUCKET_EMITIDAS).upload(ruta, archivo, { upsert: false });
        if (error) throw error;
        return ruta;
    }

    async function finalizar(f) {
        const alertaEl = $('facAlertaModal');
        const mostrar = m => { alertaEl.textContent = m; alertaEl.hidden = false; };
        alertaEl.hidden = true;

        const pdf = $('facFilePdf').files[0];
        const xml = $('facFileXml').files[0];

        if (!pdf && !xml && !f.factura_pdf && !f.factura_xml) return mostrar('Adjunta al menos el PDF o el XML de la factura.');
        if (pdf && !pdf.name.toLowerCase().endsWith('.pdf')) return mostrar('El archivo PDF no tiene formato .pdf.');
        if (xml && !xml.name.toLowerCase().endsWith('.xml')) return mostrar('El archivo XML no tiene formato .xml.');
        if ((pdf && pdf.size > MAX_BYTES) || (xml && xml.size > MAX_BYTES)) return mostrar('Cada archivo debe pesar máximo 5 MB.');

        const btn = $('btnFinalizar');
        const original = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span> Guardando…';

        try {
            const cambios = { estado: 'finalizada', finalizada_at: new Date().toISOString() };
            const viejos = [];

            if (pdf) { if (f.factura_pdf) viejos.push(f.factura_pdf); cambios.factura_pdf = await subir(f, pdf, 'pdf'); }
            if (xml) { if (f.factura_xml) viejos.push(f.factura_xml); cambios.factura_xml = await subir(f, xml, 'xml'); }

            const { error } = await db.from('facturas').update(cambios).eq('id', f.id);
            if (error) throw error;

            // Limpieza de archivos reemplazados (si falla, no pasa nada)
            if (viejos.length) db.storage.from(BUCKET_EMITIDAS).remove(viejos).catch(() => {});

            Object.assign(f, cambios);
            render();
            pintarModal(f);
        } catch (err) {
            console.error(err);
            mostrar('No se pudo guardar la factura. Revisa tu conexión e inténtalo de nuevo.');
            btn.disabled = false;
            btn.innerHTML = original;
        }
    }

    // ====== EVENTOS ======
    tbody.addEventListener('click', e => {
        const ver = e.target.closest('[data-ver]');
        const ini = e.target.closest('[data-iniciar]');
        if (ver) abrirDetalle(ver.dataset.ver);
        if (ini) {
            const f = facturas.find(x => x.id === ini.dataset.iniciar);
            if (f) cambiarEstado(f, 'en_proceso');
        }
    });

    if (detalleEl) {
        detalleEl.addEventListener('click', async e => {
            const f = facturas.find(x => x.id === abierta);
            if (!f) return;

            const copiar = e.target.closest('[data-copy]');
            if (copiar) {
                try {
                    await navigator.clipboard.writeText(copiar.dataset.copy);
                    const i = copiar.querySelector('i');
                    i.className = 'fa-solid fa-check text-success';
                    setTimeout(() => { i.className = 'fa-regular fa-copy'; }, 1200);
                } catch (_) { alert('No se pudo copiar. Selecciona el texto manualmente.'); }
                return;
            }

            const arch = e.target.closest('[data-bucket]');
            if (arch) return abrirArchivo(arch.dataset.bucket, arch.dataset.path);

            const acc = e.target.closest('[data-accion]');
            if (!acc) return;
            const a = acc.dataset.accion;

            if (a === 'finalizar') return finalizar(f);
            if (acc.dataset.reabrir && !confirm('¿Reabrir esta solicitud? Pasará a "En proceso" y se conservarán los archivos cargados.')) return;
            cambiarEstado(f, a);
        });
    }

    // Tarjetas de estadísticas: filtran la tabla por estado
    const filtrarDesdeTarjeta = el => {
        filtroEl.value = el.dataset.facFiltro;
        pagina = 1;
        render();
    };
    raiz.addEventListener('click', e => {
        const t = e.target.closest('.fac-stat[data-fac-filtro]');
        if (t) filtrarDesdeTarjeta(t);
    });
    raiz.addEventListener('keydown', e => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const t = e.target.closest('.fac-stat[data-fac-filtro]');
        if (t) { e.preventDefault(); filtrarDesdeTarjeta(t); }
    });

    if (modalEl) modalEl.addEventListener('hidden.bs.modal', () => { abierta = null; });
    filtroEl.addEventListener('change', () => { pagina = 1; render(); });
    if ($('btnRefrescarFac')) $('btnRefrescarFac').addEventListener('click', cargar);

    if (conBarra) seguro('construirBarra', construirBarra);
    cargar();
})();