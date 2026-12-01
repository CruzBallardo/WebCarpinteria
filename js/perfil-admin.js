(() => {
    'use strict';

    const $ = id => document.getElementById(id);
    const saludo = $('adminSaludo');          // "Bienvenido, [nombre]"
    const nombreEl = $('adminNombre');        // tarjeta de perfil: nombre
    const correoEl = $('adminCorreo');        // tarjeta de perfil: correo
    const avatarEl = $('adminAvatar');        // tarjeta de perfil: inicial
    const btnEditar = $('btnEditarPerfil');   // lápiz

    const modalEl = $('modalPerfil');
    const form = $('formPerfil');
    const input = $('perfilNombre');
    const alerta = $('perfilAlerta');
    const btnGuardar = $('btnGuardarPerfil');

    if (!saludo && !nombreEl && !avatarEl) return;

    let usuario = null;   // usuario con sesión iniciada

    // Prioridad: nombre guardado por el usuario → deducido del correo → "Administrador"
    function nombreDe(user) {
        const meta = user.user_metadata || {};
        const guardado = [meta.nombre, meta.full_name, meta.name]
            .find(v => typeof v === 'string' && v.trim());
        if (guardado) return guardado.trim();

        // "juan.perez@..." → "Juan Perez"
        const local = (user.email || '').split('@')[0];
        const limpio = local.replace(/[._\-+]+/g, ' ').replace(/\d+/g, '').trim();
        if (!limpio) return 'Administrador';
        return limpio.split(/\s+/)
            .map(p => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
            .join(' ');
    }

    // Todo se escribe con textContent: el nombre nunca se interpreta como HTML
    function pintar(user) {
        if (!user) return;
        usuario = user;
        const nombre = nombreDe(user);

        if (saludo) saludo.textContent = nombre;
        if (nombreEl) { nombreEl.textContent = nombre; nombreEl.title = nombre; }
        if (avatarEl) avatarEl.textContent = nombre.charAt(0).toUpperCase();
        if (correoEl && user.email) { correoEl.textContent = user.email; correoEl.title = user.email; }
    }

    // ====== EDITAR NOMBRE ======
    function mostrarError(msg) {
        alerta.textContent = msg;
        alerta.hidden = false;
    }

    function abrirModal() {
        if (!usuario || !modalEl) return;
        alerta.hidden = true;
        input.classList.remove('is-invalid');
        input.value = nombreDe(usuario);
        bootstrap.Modal.getOrCreateInstance(modalEl).show();
    }

    async function guardar() {
        alerta.hidden = true;
        input.classList.remove('is-invalid');

        const nombre = input.value.replace(/\s+/g, ' ').trim();

        if (nombre && nombre.length < 2) {
            input.classList.add('is-invalid');
            return mostrarError('El nombre debe tener al menos 2 caracteres.');
        }
        if (nombre.length > 60) {
            input.classList.add('is-invalid');
            return mostrarError('El nombre no puede pasar de 60 caracteres.');
        }

        const original = btnGuardar.innerHTML;
        btnGuardar.disabled = true;
        btnGuardar.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Guardando…';

        try {
            // Se guarda en la propia cuenta de Supabase Auth (sin tablas ni SQL).
            // Si queda vacío, se borra y vuelve a usarse el nombre deducido del correo.
            const { data, error } = await db.auth.updateUser({ data: { nombre: nombre || null } });
            if (error) throw error;

            pintar(data.user);
            bootstrap.Modal.getOrCreateInstance(modalEl).hide();
        } catch (err) {
            console.error('No se pudo guardar el nombre:', err);
            mostrarError('No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.');
        } finally {
            btnGuardar.disabled = false;
            btnGuardar.innerHTML = original;
        }
    }

    if (btnEditar && modalEl && form) {
        btnEditar.addEventListener('click', abrirModal);
        btnGuardar.addEventListener('click', guardar);
        form.addEventListener('submit', e => { e.preventDefault(); guardar(); });
        modalEl.addEventListener('shown.bs.modal', () => { input.focus(); input.select(); });
    }

    // ====== CARGA INICIAL ======
    async function iniciar() {
        try {
            // 1) Rápido: la sesión ya está guardada en el navegador
            const { data } = await db.auth.getSession();
            pintar(data && data.session && data.session.user);

            // 2) Datos frescos del servidor
            const { data: fresco } = await db.auth.getUser();
            pintar(fresco && fresco.user);
        } catch (err) {
            console.error('No se pudo cargar el perfil del administrador:', err);
        }
    }

    // Si la sesión cambia (inicio de sesión, renovación del token, nombre editado), se actualiza
    db.auth.onAuthStateChange((_evento, sesion) => {
        if (sesion) pintar(sesion.user);
    });

    iniciar();
})();