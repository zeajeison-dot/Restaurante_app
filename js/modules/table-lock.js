
/**
 * ==========================================================
 * RESTOPOS - BLOQUEO EXCLUSIVO DE MESAS
 * ==========================================================
 *
 * Controla la adquisición, renovación y liberación
 * del bloqueo de una mesa para los usuarios meseros.
 *
 * - Un mesero no puede adquirir una mesa bloqueada
 *   por otro usuario.
 * - El bloqueo se renueva mientras la mesa permanece abierta.
 * - El bloqueo vence automáticamente si se pierde la sesión
 *   o el navegador se cierra inesperadamente.
 * - El administrador no adquiere ni modifica bloqueos.
 *
 * ==========================================================
 */

window.RestoposTableLock = (() => {

    const LEASE_MS = 90 * 1000;
    const RENEW_INTERVAL_MS = 25 * 1000;

    let activeLock = null;
    let renewalTimer = null;
    let renewalInProgress = false;
    let releaseInProgress = false;
    let handlingLockLoss = false;

    function getRole() {
        return localStorage.getItem('restopos_current_role');
    }

    function getUser() {
        return window.auth && window.auth.currentUser
            ? window.auth.currentUser
            : null;
    }

    function getUserName() {
        return (
            localStorage.getItem('restopos_current_user') ||
            getUser()?.email ||
            'Mesero'
        );
    }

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

        return 0;
    }

    function createLockError(code, message, ownerName = '') {

        const error = new Error(message);

        error.code = code;
        error.ownerName = ownerName;

        return error;
    }

    function stopRenewal() {

        if (renewalTimer) {
            clearInterval(renewalTimer);
            renewalTimer = null;
        }
    }

    function startRenewal() {

        stopRenewal();

        renewalTimer = setInterval(() => {

            renewActiveLock();

        }, RENEW_INTERVAL_MS);
    }

    /**
     * Adquirir el bloqueo de una mesa.
     */
    
async function acquire(table) {

    // El administrador no utiliza bloqueos.
    if (getRole() !== 'mesero') {
        return {
            acquired: true,
            bypassed: true
        };
    }

    const user = getUser();

    if (!user) {
        throw new Error(
            'No existe una sesión autenticada.'
        );
    }

    if (!table || table.id === undefined) {
        throw new Error(
            'No se recibió una mesa válida.'
        );
    }

    if (releaseInProgress) {
        throw new Error(
            'Espere a que termine la liberación de la mesa anterior.'
        );
    }

    const tableId = String(table.id);

    const documentId = String(
        table._docId || `mesa_${table.id}`
    );

    // Si existe otro bloqueo local, liberarlo primero.
    if (
        activeLock &&
        activeLock.documentId !== documentId
    ) {

        const released = await release();

        if (!released) {
            throw new Error(
                'No se pudo liberar la mesa anterior. Intente nuevamente.'
            );
        }
    }

    const uid = user.uid;
    const ownerName = getUserName();

    const Timestamp = window.firebase.firestore.Timestamp;

    const committedTable = await window.RestoposDB.updateTable(
        documentId,

        cloudTable => {

            const currentOwner =
                cloudTable.lockOwnerUid || null;

            const currentExpiry = getExpiryMilliseconds(
                cloudTable.lockExpiresAt
            );

            const now = Date.now();

            // Bloqueo vigente de otro mesero.
            if (
                currentOwner &&
                currentOwner !== uid &&
                currentExpiry > now
            ) {

                throw createLockError(
                    'restopos/table-locked',

                    `Esta mesa está siendo atendida por ${cloudTable.lockOwnerName || 'otro mesero'}.`,

                    cloudTable.lockOwnerName || 'Otro mesero'
                );
            }

            // Adquirir o recuperar el bloqueo.
            return {
                lockOwnerUid: uid,
                lockOwnerName: ownerName,
                lockExpiresAt: Timestamp.fromMillis(
                    now + LEASE_MS
                )
            };
        }
    );

    activeLock = {
        tableId,
        documentId,
        uid,
        ownerName,
        expiresAtMs: getExpiryMilliseconds(
            committedTable.lockExpiresAt
        )
    };

    startRenewal();

    console.log(
        'RESTOPOS: Bloqueo adquirido para la mesa:',
        tableId
    );

    return {
        acquired: true,
        table: committedTable
    };
}

    /**
     * Renovar automáticamente el bloqueo vigente.
     */
    
async function renewActiveLock() {

    if (
        !activeLock ||
        getRole() !== 'mesero' ||
        renewalInProgress ||
        releaseInProgress
    ) {
        return;
    }

    const lock = activeLock;
    const user = getUser();

    if (!user || user.uid !== lock.uid) {
        return;
    }

    // No intentar renovar un bloqueo que ya venció.
    if (Date.now() >= lock.expiresAtMs) {

        await handleLockLoss(lock);

        return;
    }

    renewalInProgress = true;

    console.log(
        'RESTOPOS: Iniciando renovación.',
        {
            mesa: lock.tableId,
            hora: new Date().toLocaleTimeString(),
            segundosRestantes: Math.round(
                (lock.expiresAtMs - Date.now()) / 1000
            )
        }
    );

    try {

        const Timestamp = window.firebase.firestore.Timestamp;

        const committedTable = await window.RestoposDB.updateTable(
            lock.documentId,

            cloudTable => {

                const currentExpiry = getExpiryMilliseconds(
                    cloudTable.lockExpiresAt
                );

                // Diagnóstico: datos leídos desde Firestore.
                console.log(
                    'RESTOPOS: Datos leídos en transacción de renovación.',
                    {
                        mesa: lock.tableId,
                        propietarioFirestore: cloudTable.lockOwnerUid,
                        propietarioLocal: lock.uid,
                        vencimientoFirestore: new Date(
                            currentExpiry
                        ).toLocaleTimeString(),
                        horaLocal: new Date(
                            Date.now()
                        ).toLocaleTimeString(),
                        diferenciaSegundos: Math.round(
                            (currentExpiry - Date.now()) / 1000
                        )
                    }
                );

                // Comprobar que todavía somos propietarios.
                if (
                    cloudTable.lockOwnerUid !== lock.uid
                ) {

                    throw createLockError(
                        'restopos/lock-lost',
                        'El bloqueo de esta mesa pertenece a otro usuario.'
                    );
                }

                // No recuperar bloqueos vencidos mediante renovación.
                if (currentExpiry <= Date.now()) {

                    throw createLockError(
                        'restopos/lock-lost',
                        'El bloqueo de esta mesa ya venció.'
                    );
                }

                return {
                    lockExpiresAt: Timestamp.fromMillis(
                        Date.now() + LEASE_MS
                    )
                }
            }
        );

        // Comprobar que el bloqueo sigue siendo el mismo.
        if (
            activeLock &&
            activeLock.documentId === lock.documentId &&
            activeLock.uid === lock.uid
        ) {

            activeLock.expiresAtMs = getExpiryMilliseconds(
                committedTable.lockExpiresAt
            );

            console.log(
                'RESTOPOS: Renovación confirmada.',
                {
                    mesa: lock.tableId,
                    hora: new Date().toLocaleTimeString(),
                    nuevoVencimiento: new Date(
                        activeLock.expiresAtMs
                    ).toLocaleTimeString()
                }
            );
        }

    } catch (error) {

        console.error(
            'RESTOPOS: Error renovando bloqueo:',
            error.code,
            error.message
        );

        // Pérdida confirmada del bloqueo.
        if (
            error.code === 'restopos/lock-lost' ||
            Date.now() >= lock.expiresAtMs
        ) {

            await handleLockLoss(lock);
        }

        // Los errores temporales de conexión no eliminan
        // inmediatamente el bloqueo local.
        // El siguiente ciclo podrá intentar renovarlo.

    } finally {

        renewalInProgress = false;
    }
}


    /**
     * Gestionar la pérdida del bloqueo.
     */
    async function handleLockLoss(lock) {

        if (
            handlingLockLoss ||
            !activeLock ||
            activeLock.documentId !== lock.documentId ||
            activeLock.uid !== lock.uid
        ) {
            return;
        }

        handlingLockLoss = true;

        stopRenewal();

        activeLock = null;

        try {

            showCustomAlert(
                'Se perdió el bloqueo de esta mesa. Otro usuario puede estar atendiéndola. Regresará a la pantalla de mesas.'
            );

            if (
                String(currentTableId) === String(lock.tableId)
            ) {

                currentTableId = null;

                await showSection('tables-section');
            }

        } finally {

            handlingLockLoss = false;
        }
    }

    /**
     * Liberar el bloqueo de la mesa actual.
     */
    async function release() {

        if (!activeLock) {

            stopRenewal();

            return true;
        }

        // Evitar dos liberaciones simultáneas.
        if (releaseInProgress) {
            return false;
        }

        const lock = activeLock;

        if (getRole() !== 'mesero') {
            return true;
        }

        const user = getUser();

        if (!user || user.uid !== lock.uid) {
            return false;
        }

        releaseInProgress = true;

        // Detener temporalmente la renovación.
        stopRenewal();

        try {

            await window.RestoposDB.updateTable(
                lock.documentId,

                cloudTable => {

                    // Nunca modificar el bloqueo de otro usuario.
                    if (
                        cloudTable.lockOwnerUid !== lock.uid
                    ) {
                        return null;
                    }

                    return {
                        lockOwnerUid: null,
                        lockOwnerName: null,
                        lockExpiresAt: null
                    };
                }
            );

            // Limpiar el estado local solo después
            // de completar la operación en Firebase.
            if (
                activeLock &&
                activeLock.documentId === lock.documentId &&
                activeLock.uid === lock.uid
            ) {

                activeLock = null;
            }

            console.log(
                'RESTOPOS: Bloqueo liberado para la mesa:',
                lock.tableId
            );

            return true;

        } catch (error) {

            console.error(
                'RESTOPOS: No se pudo liberar el bloqueo:',
                error.code,
                error.message
            );

            // Si continúa siendo nuestro bloqueo y sigue vigente,
            // reactivar la renovación automática.
            if (
                activeLock &&
                activeLock.documentId === lock.documentId &&
                activeLock.uid === lock.uid &&
                Date.now() < activeLock.expiresAtMs
            ) {

                startRenewal();
            }

            return false;

        } finally {

            releaseInProgress = false;
        }
    }

    /**
     * Consultar si existe un bloqueo local activo.
     */
    function hasActiveLock() {
        return activeLock !== null;
    }

    /**
     * Obtener el identificador de la mesa bloqueada.
     */
    function getActiveTableId() {
        return activeLock ? activeLock.tableId : null;
    }

    /**
     * API pública.
     */
    return {
        acquire,
        release,
        hasActiveLock,
        getActiveTableId
    };

})();

console.log(
    'RESTOPOS: Módulo de bloqueo de mesas preparado.'
);
