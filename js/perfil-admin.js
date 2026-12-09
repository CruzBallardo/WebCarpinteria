(() => {
    'use strict';

    const $ = id => document.getElementById(id);
    const saludo = $('adminSaludo');          // "Bienvenido, [nombre]"
    const nombreEl = $('adminNombre');        // tarjeta de perfil: nombre
    const correoEl = $('adminCorreo');        // tarjeta de perfil: correo
    const avatarEl = $('adminAvatar');        // tarjeta de perfil: foto / inicial
    const btnEditar = $('btnEditarPerfil');   // lápiz

    const modalEl = $('modalPerfil');
    const form = $('formPerfil');
    const input = $('perfilNombre');
    const alerta = $('perfilAlerta');
    const btnGuardar = $('btnGuardarPerfil');
    const previewEl = $('perfilAvatarPreview');
    const inputFoto = $('perfilFoto');
    const btnFoto = $('btnElegirFoto');
    const btnQuitar = $('btnQuitarFoto');
    const correoModal = $('perfilCorreo');

    if (!saludo && !nombreEl && !avatarEl) return;

    const BUCKET = 'avatares';
    const MAX_ORIGINAL = 15 * 1024 * 1024;   // límite de la foto elegida (luego se reduce a ~30 KB)
    const LADO = 256;                         // la foto final es de 256 × 256 px

    let usuario = null;        // usuario con sesión iniciada
    let fotoBlob = null;       // foto nueva elegida (aún sin subir)
    let fotoURL = null;        // URL temporal de la vista previa
    let quitarFoto = false;    // el usuario pidió quitar su foto

    // ====== DATOS DEL USUARIO ======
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

    // La foto vive en Storage; en la cuenta solo se guarda su ruta
    function avatarDe(user) {
        const ruta = user.user_metadata && user.user_metadata.avatar_path;
        return ruta ? db.storage.from(BUCKET).getPublicUrl(ruta).data.publicUrl : null;
    }

    // Muestra la foto en un círculo; si no hay foto (o no carga) deja la inicial
    function aplicarAvatar(el, url, inicial) {
        if (!el) return;
        el.textContent = inicial;
        el.style.backgroundImage = '';
        if (!url) return;

        const img = new Image();
        img.onload = () => {
            el.textContent = '';
            el.style.backgroundImage = `url("${url}")`;
            el.style.backgroundSize = 'cover';
            el.style.backgroundPosition = 'center';
        };
        img.src = url;
    }

    // Todo se escribe con textContent: el nombre nunca se interpreta como HTML
    function pintar(user) {
        if (!user) return;
        usuario = user;
        const nombre = nombreDe(user);

        if (saludo) saludo.textContent = nombre;
        if (nombreEl) { nombreEl.textContent = nombre; nombreEl.title = nombre; }
        if (correoEl && user.email) { correoEl.textContent = user.email; correoEl.title = user.email; }
        aplicarAvatar(avatarEl, avatarDe(user), nombre.charAt(0).toUpperCase());
    }

    // ====== FOTO: recorte cuadrado y reducción ======
    function recortar(archivo) {
        return new Promise((resolve, reject) => {
            const url = URL.createObjectURL(archivo);
            const img = new Image();
            img.onload = () => {
                URL.revokeObjectURL(url);
                const lado = Math.min(img.width, img.height);
                const sx = (img.width - lado) / 2;
                const sy = (img.height - lado) / 2;
                const c = document.createElement('canvas');
                c.width = c.height = LADO;
                const ctx = c.getContext('2d');
                ctx.fillStyle = '#fff';                                   // PNG transparente → fondo blanco
                ctx.fillRect(0, 0, LADO, LADO);
                ctx.drawImage(img, sx, sy, lado, lado, 0, 0, LADO, LADO);
                c.toBlob(b => b ? resolve(b) : reject(new Error('blob')), 'image/jpeg', 0.88);
            };
            img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('imagen')); };
            img.src = url;
        });
    }

    // ====== MODAL ======
    function mostrarError(msg) { alerta.textContent = msg; alerta.hidden = false; }

    function liberarVistaPrevia() {
        if (fotoURL) { URL.revokeObjectURL(fotoURL); fotoURL = null; }
    }

    // Dibuja la vista previa del modal según lo que haya elegido el usuario
    function pintarVistaPrevia() {
        const nombre = (input.value.trim() || nombreDe(usuario));
        const inicial = nombre.charAt(0).toUpperCase();
        const actual = quitarFoto ? null : avatarDe(usuario);
        const url = fotoURL || actual;

        previewEl.textContent = inicial;
        previewEl.style.backgroundImage = '';
        if (url) {
            previewEl.textContent = '';
            previewEl.style.backgroundImage = `url("${url}")`;
        }
        btnQuitar.hidden = !url;
    }

    function abrirModal() {
        if (!usuario || !modalEl) return;
        alerta.hidden = true;
        input.classList.remove('is-invalid');
        input.value = nombreDe(usuario);
        if (correoModal) correoModal.textContent = usuario.email || '';

        liberarVistaPrevia();
        fotoBlob = null;
        quitarFoto = false;
        inputFoto.value = '';
        pintarVistaPrevia();

        bootstrap.Modal.getOrCreateInstance(modalEl).show();
    }

    async function elegirFoto() {
        const f = inputFoto.files[0];
        if (!f) return;
        alerta.hidden = true;

        if (!/^image\/(jpeg|png|webp)$/.test(f.type)) {
            inputFoto.value = '';
            return mostrarError('Formato no permitido. Usa JPG, PNG o WEBP.');
        }
        if (f.size > MAX_ORIGINAL) {
            inputFoto.value = '';
            return mostrarError('La imagen es demasiado grande (máximo 15 MB).');
        }

        try {
            fotoBlob = await recortar(f);
            liberarVistaPrevia();
            fotoURL = URL.createObjectURL(fotoBlob);
            quitarFoto = false;
            pintarVistaPrevia();
        } catch (err) {
            console.error(err);
            inputFoto.value = '';
            mostrarError('No se pudo leer la imagen. Prueba con otra en JPG, PNG o WEBP.');
        }
    }

    function quitar() {
        liberarVistaPrevia();
        fotoBlob = null;
        quitarFoto = true;
        inputFoto.value = '';
        pintarVistaPrevia();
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

        const rutaVieja = usuario.user_metadata && usuario.user_metadata.avatar_path;
        let rutaNueva = null;

        try {
            // Si queda vacío, se borra y vuelve a usarse el nombre deducido del correo
            const cambios = { nombre: nombre || null };

            if (fotoBlob) {
                // 1) Subir la foto nueva a la carpeta del propio usuario
                rutaNueva = `${usuario.id}/${Date.now()}.jpg`;
                const { error: errUp } = await db.storage.from(BUCKET)
                    .upload(rutaNueva, fotoBlob, { contentType: 'image/jpeg', upsert: false });
                if (errUp) throw errUp;
                cambios.avatar_path = rutaNueva;
            } else if (quitarFoto) {
                cambios.avatar_path = null;
            }

            // 2) Guardar nombre y foto en la propia cuenta (sin tablas ni SQL por usuario)
            const { data, error } = await db.auth.updateUser({ data: cambios });
            if (error) throw error;

            // 3) Borrar la foto anterior (si falla, no pasa nada)
            if (rutaVieja && (fotoBlob || quitarFoto)) {
                db.storage.from(BUCKET).remove([rutaVieja]).catch(() => {});
            }

            pintar(data.user);
            bootstrap.Modal.getOrCreateInstance(modalEl).hide();
        } catch (err) {
            console.error('No se pudo guardar el perfil:', err);
            // Si la foto ya se había subido pero falló el guardado, se limpia
            if (rutaNueva) db.storage.from(BUCKET).remove([rutaNueva]).catch(() => {});
            mostrarError(fotoBlob
                ? 'No se pudo subir la foto. Revisa tu conexión e inténtalo de nuevo.'
                : 'No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.');
        } finally {
            btnGuardar.disabled = false;
            btnGuardar.innerHTML = original;
        }
    }

    if (btnEditar && modalEl && form) {
        btnEditar.addEventListener('click', abrirModal);
        btnGuardar.addEventListener('click', guardar);
        form.addEventListener('submit', e => { e.preventDefault(); guardar(); });

        btnFoto.addEventListener('click', () => inputFoto.click());
        previewEl.addEventListener('click', () => inputFoto.click());
        inputFoto.addEventListener('change', elegirFoto);
        btnQuitar.addEventListener('click', quitar);

        // La inicial de la vista previa sigue al nombre mientras escribes (si no hay foto)
        input.addEventListener('input', () => { if (!fotoURL) pintarVistaPrevia(); });

        modalEl.addEventListener('shown.bs.modal', () => { input.focus(); input.select(); });
        modalEl.addEventListener('hidden.bs.modal', () => {
            liberarVistaPrevia();
            fotoBlob = null;
            quitarFoto = false;
            inputFoto.value = '';
        });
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

    // Si la sesión cambia (inicio de sesión, renovación del token, perfil editado), se actualiza
    db.auth.onAuthStateChange((_evento, sesion) => {
        if (sesion) pintar(sesion.user);
    });

    iniciar();
})();