
/**
 * ==========================================================
 * RESTOPOS - ACTUALIZACIÓN AUTOMÁTICA DE BLOQUEOS DE MESAS
 * ==========================================================
 *
 * Escucha los cambios de Firestore y actualiza los indicadores
 * de disponibilidad de las mesas.
 *
 * También programa una actualización local cuando vence
 * un bloqueo, aunque Firestore no genere una nueva escritura.
 * ==========================================================
 */

window.RestoposTableRealtime = (() => {

    let unsubscribe = null;
    let expiryTimer = null;
    let activeUid = null;

    function getExpiryMilliseconds(value) {
        if (value && typeof value.toMillis === 'function') {
            return value.toMillis();
        }

        if (typeof value === 'number') {
            return value;
        }

        if (value instanceof Date) {
            return value.getTime();
        }

        if (typeof value === 'string') {
            return Date.parse(value) || 0;
        }

        return 0;
    }

    function renderIfVisible() {
        const section = document.getElementById('tables-section');

        if (
            section &&
            !section.classList.contains('hidden') &&
            typeof renderTables === 'function'
        ) {
            renderTables();
        }
    }

    function scheduleNextExpiry() {
        // Cancelar el temporizador anterior.
        if (expiryTimer !== null) {
            clearTimeout(expiryTimer);
            expiryTimer = null;
        }

        // Solo actualizar bloqueos para los meseros.
        if (localStorage.getItem('restopos_current_role') !== 'mesero') {
            return;
        }

        const now = Date.now();
        let nextExpiry = Infinity;

        // Buscar únicamente bloqueos que todavía no han vencido.
        if (Array.isArray(tables)) {
            tables.forEach(table => {
                if (!table.lockOwnerUid) return;

                const expiry = getExpiryMilliseconds(
                    table.lockExpiresAt
                );

                if (expiry > now && expiry < nextExpiry) {
                    nextExpiry = expiry;
                }
            });
        }

        // No hay vencimientos futuros.
        if (nextExpiry === Infinity) {
            console.log(
                'RESTOPOS: No hay bloqueos pendientes de vencimiento.'
            );
            return;
        }

        // Esperar hasta 500 ms después del vencimiento.
        const delay = nextExpiry - now + 500;

        console.log(
            'RESTOPOS: Próximo vencimiento en segundos:',
            Math.ceil(delay / 1000)
        );

        expiryTimer = setTimeout(() => {

            console.log(
                'RESTOPOS: Temporizador de vencimiento ejecutado.'
            );

            // Actualizar la lista de mesas.
            renderIfVisible();

            // Programar el siguiente vencimiento futuro.
            scheduleNextExpiry();

        }, delay);
    }

    function stop() {
        if (unsubscribe) {
            unsubscribe();
            unsubscribe = null;
        }

        if (expiryTimer) {
            clearTimeout(expiryTimer);
            expiryTimer = null;
        }

        activeUid = null;
    }

    function start() {
        const user = window.auth?.currentUser;

        if (!user) {
            stop();
            return false;
        }

        if (localStorage.getItem('restopos_current_role') !== 'mesero') {
            stop();
            return false;
        }

        if (activeUid === user.uid && unsubscribe) {
            return true;
        }

        stop();

        activeUid = user.uid;

        try {
            unsubscribe = window.RestoposDB.listenCollection(
                'mesas',

                cloudTables => {
                    if (
                        !window.auth?.currentUser ||
                        window.auth.currentUser.uid !== activeUid
                    ) {
                        return;
                    }

                    const applied = applyCloudTablesSnapshot(cloudTables);

                    if (applied) {
                        renderIfVisible();
                    }

                    // Programar siempre el vencimiento del próximo bloqueo.
                    scheduleNextExpiry();
                },

                error => {
                    console.error(
                        'RESTOPOS: Error en sincronización automática de mesas:',
                        error
                    );
                }
            );

            return true;

        } catch (error) {
            console.error(
                'RESTOPOS: No se pudo iniciar la sincronización de mesas:',
                error
            );

            stop();
            return false;
        }
    }

    return {
        start,
        stop
    };

})();

console.log(
    'RESTOPOS: Sincronización automática de bloqueos preparada.'
);
