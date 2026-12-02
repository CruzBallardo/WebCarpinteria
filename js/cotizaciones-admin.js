(() => {
    'use strict';

    const $ = id => document.getElementById(id);
    const tbody = $('tbodyCotizaciones');
    if (!tbody) return;

    const statEl = $('statCotizaciones');          // número de "pendientes" en el Inicio
    const btnRefrescar = $('btnRefrescarCot');
    const modalEl = $('modalCotizacion');
    const detalleEl = $('cotDetalle');
    let modal = null;

    // El modal se crea solo cuando se necesita (si falta en el HTML no tumba el script)
    const getModal = () => modal || (modal = bootstrap.Modal.getOrCreateInstance(modalEl));

    // Ejecuta un paso "decorativo": si falla, lo avisa en consola pero no bloquea la tabla
    const seguro = (nombre, fn) => {
        try { fn(); } catch (err) { console.error(`[cotizaciones] ${nombre}:`, err); }
    };

    const TABLA = 'cotizaciones';

    /* Estados (se guardan en 3 columnas booleanas: en_proceso, atendida, rechazada)
       - pendiente: ninguna activa
       - proceso:   en_proceso
       - aceptada:  atendida
       - rechazada: rechazada                                                        */
    const ESTADOS = {
        pendiente: { txt: 'Pendiente',  cls: 'text-bg-warning' },
        proceso:   { txt: 'En proceso', cls: 'text-bg-primary' },
        aceptada:  { txt: 'Atendida',   cls: 'text-bg-success' },
        rechazada: { txt: 'Rechazada',  cls: 'text-bg-danger'  }
    };

    const CAMBIOS = {
        pendiente: { en_proceso: false, atendida: false, rechazada: false },
        proceso:   { en_proceso: true,  atendida: false, rechazada: false },
        aceptada:  { en_proceso: false, atendida: true,  rechazada: false },
        rechazada: { en_proceso: false, atendida: false, rechazada: true  }
    };

    const MENSAJE_VACIO = {
        pendiente: 'No hay cotizaciones pendientes.',
        proceso:   'No hay cotizaciones en proceso.',
        aceptada:  'Aún no hay cotizaciones atendidas.',
        rechazada: 'No hay cotizaciones rechazadas.',
        todas:     'Aún no hay cotizaciones.'
    };

    let cotizaciones = [];
    let abierta = null; // id de la cotización abierta en el modal

    // Filtros: arranca en "Pendientes"
    const filtros = { estado: 'pendiente', texto: '', fecha: 'todas', orden: 'recientes' };

    // ====== UTILIDADES ======
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    const fecha = iso => iso ? new Date(iso).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
    const quitarAcentos = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

    const estadoDe = c => c.rechazada ? 'rechazada'
                        : c.atendida ? 'aceptada'
                        : c.en_proceso ? 'proceso'
                        : 'pendiente';

    const badge = c => {
        const e = ESTADOS[estadoDe(c)];
        return `<span class="badge ${e.cls}">${e.txt}</span>`;
    };

    const nombreCompleto = c => [c.nombre, c.apellido].filter(Boolean).join(' ');

    // ====== FILTRADO ======
    function listaFiltrada() {
        const palabras = quitarAcentos(filtros.texto).split(/\s+/).filter(Boolean);
        const hoy = new Date(); hoy.setHours(0, 0, 0, 0);

        const lista = cotizaciones.filter(c => {
            if (filtros.estado !== 'todas' && estadoDe(c) !== filtros.estado) return false;

            if (palabras.length) {
                const texto = quitarAcentos([c.nombre, c.apellido, c.telefono, c.correo, c.descripcion, c.madera].join(' '));
                if (!palabras.every(w => texto.includes(w))) return false;
            }

            if (filtros.fecha !== 'todas') {
                const d = c.created_at ? new Date(c.created_at) : null;
                if (!d || isNaN(d)) return false;
                const dias = Math.round((hoy - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
                if (filtros.fecha === 'hoy' ? dias !== 0 : (dias < 0 || dias > Number(filtros.fecha) - 1)) return false;
            }
            return true;
        });

        const t = c => { const d = new Date(c.created_at); return isNaN(d) ? 0 : d.getTime(); };
        lista.sort((a, b) => filtros.orden === 'antiguas' ? t(a) - t(b) : t(b) - t(a));
        return lista;
    }

    // ====== CARGAR ======
    async function cargar() {
        tbody.innerHTML = '<tr><td colspan="5" class="text-center text-secondary py-5">Cargando…</td></tr>';
        if ($('cotVacio')) $('cotVacio').hidden = true;

        try {
            if (typeof db === 'undefined') throw new Error('No se encontró la conexión a la base de datos (variable "db").');

            const { data, error } = await db
                .from(TABLA)
                .select('*')
                .order('created_at', { ascending: false });
            if (error) throw error;

            cotizaciones = data || [];
            render();
        } catch (err) {
            console.error('[cotizaciones] cargar:', err);
            tbody.innerHTML = `<tr><td colspan="5" class="text-center text-danger py-5">No se pudieron cargar las cotizaciones.<br><small>${esc(err && err.message ? err.message : err)}</small></td></tr>`;
        }
    }

    // ====== RENDER ======
    function botonRapido(c, estado) {
        // Acción rápida de la tabla según el estado actual
        if (estado === 'pendiente') return `
            <button class="btn btn-sm btn-outline-primary" data-rapido="${c.id}" data-a="proceso" title="Marcar en proceso">
                <i class="fa-solid fa-play"></i>
            </button>`;
        if (estado === 'proceso') return `
            <button class="btn btn-sm btn-outline-success" data-rapido="${c.id}" data-a="aceptada" title="Marcar como atendida">
                <i class="fa-solid fa-check"></i>
            </button>`;
        if (estado === 'aceptada') return `
            <button class="btn btn-sm btn-outline-warning" data-rapido="${c.id}" data-a="pendiente" title="Marcar como pendiente">
                <i class="fa-solid fa-rotate-left"></i>
            </button>`;
        return '';   // rechazada: se reabre desde el detalle
    }

    function pintarEstadisticas() {
        const cuentas = { pendiente: 0, proceso: 0, aceptada: 0, rechazada: 0 };
        cotizaciones.forEach(c => { cuentas[estadoDe(c)]++; });

        // Tarjeta del Inicio: solo las realmente pendientes
        if (statEl) statEl.textContent = cuentas.pendiente;

        document.querySelectorAll('#cotStats [data-cuenta]').forEach(el => {
            el.textContent = cuentas[el.dataset.cuenta] ?? 0;
        });
        document.querySelectorAll('#cotChips .cot-chip, #cotStats .cot-stat').forEach(b =>
            b.classList.toggle('activo', b.dataset.estado === filtros.estado));
    }

    function render() {
        seguro('estadísticas', pintarEstadisticas);

        const lista = listaFiltrada();
        const vacio = $('cotVacio');

        if (!lista.length) {
            tbody.innerHTML = '';
            if (vacio) {
                const hayBusqueda = !!quitarAcentos(filtros.texto) || filtros.fecha !== 'todas';
                const p = vacio.querySelector('p');
                if (p) p.textContent = hayBusqueda && cotizaciones.length
                    ? 'Ninguna cotización coincide con la búsqueda o los filtros.'
                    : (MENSAJE_VACIO[filtros.estado] || 'No se encontraron cotizaciones.');
                vacio.hidden = false;
            }
            return;
        }
        if (vacio) vacio.hidden = true;

        tbody.innerHTML = lista.map(c => {
            const estado = estadoDe(c);
            return `
            <tr>
                <td>
                    <div class="fw-semibold">${esc(nombreCompleto(c))}</div>
                    <div class="small text-secondary">${esc(c.telefono)}</div>
                </td>
                <td style="max-width: 280px;">
                    <div class="text-truncate">${esc(c.descripcion)}</div>
                    ${c.madera ? `<span class="small text-secondary">Madera: ${esc(c.madera)}</span>` : ''}
                </td>
                <td class="small text-nowrap">${fecha(c.created_at)}</td>
                <td>${badge(c)}</td>
                <td class="text-nowrap">
                    <button class="btn btn-sm btn-outline-secondary" data-ver="${c.id}" title="Ver detalle">
                        <i class="fa-solid fa-eye"></i>
                    </button>
                    ${botonRapido(c, estado)}
                    ${estado === 'pendiente' || estado === 'proceso' ? `
                    <button type="button" class="btn btn-sm cot-btn-rechazar" data-rechazar="${c.id}" title="Rechazar cotización" aria-label="Rechazar cotización">
                        <i class="fa-solid fa-xmark"></i>
                    </button>` : ''}
                </td>
            </tr>`;
        }).join('');
    }

    // ====== DETALLE (mismo esquema que el modal de facturación) ======
    const fila = (label, valor) => valor
        ? `
        <div class="d-flex justify-content-between align-items-center border-bottom py-2 gap-2">
            <div style="min-width:0">
                <div class="small text-secondary">${label}</div>
                <div class="fw-semibold text-break">${esc(valor)}</div>
            </div>
            <button type="button" class="btn btn-sm btn-outline-secondary flex-shrink-0" data-copy="${esc(valor)}" title="Copiar">
                <i class="fa-regular fa-copy"></i>
            </button>
        </div>`
        : `
        <div class="border-bottom py-2">
            <div class="small text-secondary">${label}</div>
            <div class="text-secondary">No proporcionado</div>
        </div>`;

    function enlaceWhatsApp(c) {
        const tel0 = String(c.telefono ?? '').replace(/\D/g, '');
        const tel = tel0.length === 10 ? '52' + tel0 : tel0;
        const resumen = String(c.descripcion || '').trim().replace(/\s+/g, ' ').slice(0, 500);
        const texto = `Hola ${c.nombre ?? ''}, te escribimos de Hermanos Barrientos sobre tu cotización.\n\nEsto fue lo que nos solicitaste:\n"${resumen}"`;
        return `
            <a class="btn btn-outline-success btn-sm" target="_blank" rel="noopener"
               href="https://wa.me/${esc(tel)}?text=${encodeURIComponent(texto)}">
                <i class="fa-brands fa-whatsapp me-1"></i> Responder por WhatsApp
            </a>`;
    }

    function panelGestion(c) {
        const estado = estadoDe(c);

        if (estado === 'pendiente') {
            return `
                <p class="text-secondary mb-3">Aún no has atendido esta cotización.</p>
                <div class="d-flex flex-wrap gap-2">
                    ${enlaceWhatsApp(c)}
                    <button type="button" class="btn btn-primary btn-sm" data-accion="proceso">
                        <i class="fa-solid fa-play me-1"></i> Marcar en proceso
                    </button>
                    <button type="button" class="btn btn-outline-danger btn-sm" data-accion="rechazada">
                        <i class="fa-solid fa-xmark me-1"></i> Rechazar
                    </button>
                </div>`;
        }

        if (estado === 'proceso') {
            return `
                <p class="text-secondary mb-3">Contacta al cliente, define los detalles y cierra la cotización cuando termines.</p>
                <div class="d-flex flex-wrap gap-2">
                    ${enlaceWhatsApp(c)}
                    <button type="button" class="btn btn-outline-secondary btn-sm" data-accion="pendiente">
                        <i class="fa-solid fa-rotate-left me-1"></i> Regresar a pendiente
                    </button>
                    <button type="button" class="btn btn-success btn-sm" data-accion="aceptada">
                        <i class="fa-solid fa-check me-1"></i> Marcar como atendida
                    </button>
                    <button type="button" class="btn btn-outline-danger btn-sm" data-accion="rechazada">
                        <i class="fa-solid fa-xmark me-1"></i> Rechazar
                    </button>
                </div>`;
        }

        if (estado === 'aceptada') {
            return `
                <p class="text-secondary mb-3">Esta cotización ya fue atendida.</p>
                <div class="d-flex flex-wrap gap-2">
                    ${enlaceWhatsApp(c)}
                    <button type="button" class="btn btn-outline-warning btn-sm" data-accion="proceso" data-reabrir="1">
                        <i class="fa-solid fa-rotate-left me-1"></i> Reabrir
                    </button>
                </div>`;
        }

        // rechazada
        return `
            <p class="text-secondary mb-3">Esta cotización fue rechazada.</p>
            <div class="d-flex flex-wrap gap-2">
                <button type="button" class="btn btn-outline-warning btn-sm" data-accion="pendiente" data-reabrir="1">
                    <i class="fa-solid fa-rotate-left me-1"></i> Reabrir
                </button>
            </div>`;
    }

    function pintarModal(c) {
        if (!detalleEl) return;
        detalleEl.innerHTML = `
            <div class="d-flex justify-content-between align-items-start mb-3">
                <div>
                    <h3 class="h5 fw-bold mb-0">Cotización <code>#${esc(c.id)}</code></h3>
                    <div class="small text-secondary">Recibida el ${fecha(c.created_at)}</div>
                </div>
                ${badge(c)}
            </div>

            <div class="row g-3">
                <div class="col-md-5">
                    <div class="border rounded p-3 h-100">
                        <h4 class="h6 fw-semibold">Datos del cliente</h4>
                        ${fila('Nombre', nombreCompleto(c))}
                        ${fila('Teléfono', c.telefono)}
                        ${fila('Correo', c.correo)}
                    </div>
                </div>
                <div class="col-md-7">
                    <div class="border rounded p-3 h-100">
                        <h4 class="h6 fw-semibold">Proyecto</h4>
                        ${fila('Tipo de madera', c.madera ? c.madera : '')}
                        <div class="pt-2">
                            <div class="d-flex justify-content-between align-items-center mb-1">
                                <div class="small text-secondary">Descripción del proyecto</div>
                                <button type="button" class="btn btn-sm btn-outline-secondary flex-shrink-0" data-copy="${esc(c.descripcion)}" title="Copiar">
                                    <i class="fa-regular fa-copy"></i>
                                </button>
                            </div>
                            <div class="text-break" style="white-space: pre-wrap;">${esc(c.descripcion)}</div>
                        </div>
                    </div>
                </div>
            </div>

            <div class="border rounded p-3 mt-3">
                <h4 class="h6 fw-semibold">Gestión de la cotización</h4>
                ${panelGestion(c)}
            </div>`;
    }

    function abrirDetalle(id) {
        const c = cotizaciones.find(x => x.id === id);
        if (!c) return;
        if (!modalEl || !detalleEl) {
            alert('Falta el HTML del modal (#modalCotizacion y #cotDetalle).');
            return;
        }
        abierta = id;
        pintarModal(c);
        getModal().show();
    }

    // ====== CAMBIAR ESTADO ======
    async function cambiarEstado(c, nuevo) {
        const cambios = CAMBIOS[nuevo];
        if (!cambios) return false;

        const { error } = await db.from(TABLA).update(cambios).eq('id', c.id);
        if (error) {
            console.error(error);
            if (/en_proceso/i.test(error.message || '')) {
                alert('Falta la columna "en_proceso" en la tabla de cotizaciones. Ejecuta el SQL indicado en Supabase y vuelve a intentar.');
            } else {
                alert('No se pudo actualizar el estado. Intenta de nuevo.');
            }
            return false;
        }
        Object.assign(c, cambios);
        render();
        if (abierta === c.id) pintarModal(c);
        return true;
    }

    // ====== EVENTOS ======
    tbody.addEventListener('click', e => {
        const ver = e.target.closest('[data-ver]');
        const rap = e.target.closest('[data-rapido]');
        const rec = e.target.closest('[data-rechazar]');

        if (ver) return abrirDetalle(Number(ver.dataset.ver));

        if (rap) {
            const c = cotizaciones.find(x => x.id === Number(rap.dataset.rapido));
            if (c) cambiarEstado(c, rap.dataset.a);
            return;
        }

        if (rec) {
            const c = cotizaciones.find(x => x.id === Number(rec.dataset.rechazar));
            if (c && confirm('¿Rechazar esta cotización?')) cambiarEstado(c, 'rechazada');
        }
    });

    if (detalleEl) {
        detalleEl.addEventListener('click', async e => {
            const c = cotizaciones.find(x => x.id === abierta);
            if (!c) return;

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

            const acc = e.target.closest('[data-accion]');
            if (!acc) return;
            const a = acc.dataset.accion;

            if (a === 'rechazada' && !confirm('¿Rechazar esta cotización?')) return;
            if (acc.dataset.reabrir && !confirm('¿Reabrir esta cotización?')) return;
            cambiarEstado(c, a);
        });
    }

    if (modalEl) modalEl.addEventListener('hidden.bs.modal', () => { abierta = null; });

    // Tarjetas y chips: filtran por estado (clic de nuevo en la activa → todas)
    const setEstado = e => {
        filtros.estado = filtros.estado === e && e !== 'todas' ? 'todas' : e;
        render();
    };
    if ($('cotChips')) $('cotChips').addEventListener('click', e => {
        const b = e.target.closest('[data-estado]'); if (b) setEstado(b.dataset.estado);
    });
    if ($('cotStats')) $('cotStats').addEventListener('click', e => {
        const b = e.target.closest('[data-estado]'); if (b) setEstado(b.dataset.estado);
    });

    if ($('cotBuscar')) $('cotBuscar').addEventListener('input', e => { filtros.texto = e.target.value; render(); });
    if ($('cotFecha'))  $('cotFecha').addEventListener('change', e => { filtros.fecha = e.target.value; render(); });
    if ($('cotOrden'))  $('cotOrden').addEventListener('change', e => { filtros.orden = e.target.value; render(); });

    if (btnRefrescar) btnRefrescar.addEventListener('click', cargar);

    cargar();
})();