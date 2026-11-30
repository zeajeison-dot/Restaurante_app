/**
 * ==========================================================
 * RESTOPOS - SINCRONIZACIÓN SEGURA DE MESAS
 * ==========================================================
 *
 * Centraliza la incorporación de datos de Firestore al estado
 * local y protege las mesas con operaciones locales pendientes.
 *
 * Cada escritura de mesa debe incrementar _revision mediante
 * RestoposDB.updateTable() o una transacción equivalente.
 * ==========================================================
 */

const tableMutationCounts = new Map();
const deferredTableSnapshots = new Map();

function getTableSyncKey(tableId) {
    return String(tableId);
}

function getTableRevision(table) {
    return Number(table?._revision) || 0;
}

function findLocalTableIndex(tableId) {
    return tables.findIndex(
        table => getTableSyncKey(table.id) === getTableSyncKey(tableId)
    );
}

function replaceLocalTableRecord(record) {
    if (!record || record.id === undefined || record.id === null) {
        return false;
    }

    const index = findLocalTableIndex(record.id);

    if (index === -1) {
        tables.push(record);
        return true;
    }

    const current = tables[index];

    if (getTableRevision(record) < getTableRevision(current)) {
        return false;
    }

    tables[index] = record;
    return true;
}

/**
 * Marca una mesa como ocupada por una escritura local.
 * Devuelve una función que debe ejecutarse exactamente una vez
 * al terminar la operación, pasando el registro confirmado si existe.
 */
function beginTableMutation(tableId) {
    const key = getTableSyncKey(tableId);

    tableMutationCounts.set(
        key,
        (tableMutationCounts.get(key) || 0) + 1
    );

    let released = false;

    return function finishTableMutation(committedTable = null) {
        if (released) return;
        released = true;

        const remaining = (tableMutationCounts.get(key) || 1) - 1;

        if (remaining > 0) {
            tableMutationCounts.set(key, remaining);

            if (committedTable) {
                const deferred = deferredTableSnapshots.get(key);

                if (
                    !deferred ||
                    deferred === null ||
                    getTableRevision(committedTable) > getTableRevision(deferred)
                ) {
                    deferredTableSnapshots.set(key, committedTable);
                }
            }

            saveData();
            return;
        }

        tableMutationCounts.delete(key);

        const deferred = deferredTableSnapshots.get(key);
        deferredTableSnapshots.delete(key);

        // Una eliminación observada en Firestore prevalece cuando
        // la última operación local termina.
        if (deferred === null) {
            const index = findLocalTableIndex(tableId);
            if (index !== -1) {
                tables.splice(index, 1);
            }
        } else {
            let candidate = committedTable;

            if (
                deferred &&
                (
                    !candidate ||
                    getTableRevision(deferred) > getTableRevision(candidate)
                )
            ) {
                candidate = deferred;
            }

            if (candidate) {
                replaceLocalTableRecord(candidate);
            }
        }

        saveData();
    };
}

function isTableMutationPending(tableId) {
    return (tableMutationCounts.get(getTableSyncKey(tableId)) || 0) > 0;
}

/**
 * Incorpora una colección completa de mesas recibida de Firestore.
 * Conserva las mesas con escrituras pendientes y difiere su
 * actualización hasta que dichas escrituras terminen.
 */
function applyCloudTablesSnapshot(cloudTables) {
    if (!Array.isArray(cloudTables)) {
        return false;
    }

    const incomingById = new Map();

    cloudTables.forEach(record => {
        if (record && record.id !== undefined && record.id !== null) {
            incomingById.set(getTableSyncKey(record.id), record);
        }
    });

    const currentById = new Map(
        tables.map(record => [getTableSyncKey(record.id), record])
    );

    const merged = [];

    cloudTables.forEach(incoming => {
        const key = getTableSyncKey(incoming.id);
        const current = currentById.get(key);

        if (isTableMutationPending(incoming.id)) {
            const deferred = deferredTableSnapshots.get(key);

            if (
                !deferred ||
                deferred === null ||
                getTableRevision(incoming) >= getTableRevision(deferred)
            ) {
                deferredTableSnapshots.set(key, incoming);
            }

            merged.push(current || incoming);
            return;
        }

        if (
            current &&
            getTableRevision(current) > getTableRevision(incoming)
        ) {
            merged.push(current);
        } else {
            merged.push(incoming);
        }
    });

    // Conservar temporalmente las mesas que tienen una operación
    // pendiente aunque todavía no aparezcan en la colección recibida.
    tables.forEach(current => {
        const key = getTableSyncKey(current.id);

        if (incomingById.has(key)) return;

        if (isTableMutationPending(current.id)) {
            deferredTableSnapshots.set(key, null);
            merged.push(current);
        }
    });

    tables = merged;
    saveData();

    return true;
}

/**
 * Incorpora el resultado de una escritura confirmada en una mesa.
 */
function applyCommittedTable(table) {
    if (!table) return false;

    const changed = replaceLocalTableRecord(table);

    if (changed) {
        saveData();
    }

    return changed;
}
