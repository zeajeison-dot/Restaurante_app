/**
 * ==========================================================
 * SISTEMA RESTOPOS - GESTIÓN Y ADMINISTRACIÓN DE MESAS
 * MÓDULO: tables.js
 * ==========================================================
 */

/**
 * Renderiza la lista administrativa de mesas.
 */
function renderTablesAdmin() {
    const list = document.getElementById('tablesAdminList');
    if (!list) return;
    list.innerHTML = '';

    tables.forEach(t => {
        const item = document.createElement('div');
        item.className = 'product-row';
        item.innerHTML = `
            <div class="product-info">
                <span><strong>${escapeHTML(t.name)}</strong></span>
                <span style="font-size:0.75rem; color: var(--text-secondary); display:block; text-transform:uppercase;">Estado: ${escapeHTML(t.status)}</span>
            </div>
            <div class="product-actions">
                <button onclick="editTable(${t.id})" class="action-btn" title="Editar">✏️</button>
                <button onclick="deleteTable(${t.id})" class="action-btn" title="Eliminar">🗑️</button>
            </div>
        `;
        list.appendChild(item);
    });
}


/**
 * ==========================================================
 * GUARDAR MESA
 * Crea una mesa nueva o actualiza el nombre de una existente
 * directamente en Firebase Firestore.
 * ==========================================================
 */
async function saveNewTable() {
    if (!navigator.onLine) {
        showCustomAlert(
            '❌ Acción bloqueada: Debe estar conectado a internet para crear o modificar mesas.'
        );
        return;
    }

    const nameInput = document.getElementById('newTableName');
    const name = nameInput.value.trim();

    if (!name) {
        showCustomAlert('Ingrese el nombre de la mesa.');
        return;
    }

    const wasEditing = editingTableId !== null;
    let finishMutation = null;

    try {
        if (wasEditing) {
            const table = tables.find(
                t => Number(t.id) === Number(editingTableId)
            );

            if (!table) {
                showCustomAlert('No se encontró la mesa que desea editar.');
                return;
            }

            const targetTableId = table.id;
            const documentId = table._docId || `mesa_${table.id}`;

            finishMutation = beginTableMutation(targetTableId);

            const committedTable = await window.RestoposDB.updateTable(
                documentId,
                () => ({ name })
            );

            finishMutation(committedTable);
            finishMutation = null;

            cancelEditTable();

        } else {
            const numericIds = tables.map(table => Number(table.id) || 0);
            const newId = numericIds.length > 0
                ? Math.max(...numericIds) + 1
                : 1;

            const documentId = `mesa_${newId}`;
            const now = Date.now();

            const newTable = {
                id: newId,
                name,
                status: 'libre',
                items: [],
                receipts: [],
                _revision: 1,
                updatedAt: now
            };

            finishMutation = beginTableMutation(newId);

            const documentRef = window.db
                .collection('mesas')
                .doc(documentId);

            await window.RestoposDB.runTransaction(
                async transaction => {
                    const snapshot = await transaction.get(documentRef);

                    if (snapshot.exists) {
                        throw new Error(
                            'El identificador de mesa ya existe. Actualice la lista e inténtelo nuevamente.'
                        );
                    }

                    transaction.set(documentRef, newTable);
                }
            );

            finishMutation({
                ...newTable,
                _docId: documentId
            });
            finishMutation = null;
        }

        appConfig.lastUpdated = Date.now();
        saveData();

        nameInput.value = '';
        renderTablesAdmin();

        showCustomAlert(
            wasEditing
                ? 'Mesa actualizada correctamente en Firebase.'
                : 'Mesa creada correctamente en Firebase.'
        );

    } catch (error) {
        if (finishMutation) finishMutation();

        console.error(
            'RESTOPOS: Error guardando mesa en Firebase:',
            error.code,
            error.message
        );

        showCustomAlert(
            error.message ||
            'No se pudo guardar la mesa en Firebase. Verifique su conexión e inténtelo nuevamente.'
        );
    }
}


/**
 * Carga una mesa en el formulario para editarla.
 */
function editTable(id) {
    if (!navigator.onLine) {
        showCustomAlert('❌ Acción bloqueada: No hay conexión a internet para editar mesas.');
        return;
    }
    const table = tables.find(t => t.id === id);
    if (table) {
        editingTableId = id;
        document.getElementById('newTableName').value = table.name;
        document.getElementById('btnCancelTableEdit').classList.remove('hidden');
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }
}


/**
 * Cancela la edición de una mesa.
 */
function cancelEditTable() {
    editingTableId = null;
    document.getElementById('newTableName').value = '';
    document.getElementById('btnCancelTableEdit').classList.add('hidden');
}


/**
 * ==========================================================
 * ELIMINAR MESA
 * Elimina definitivamente el documento de la mesa en Firestore.
 * ==========================================================
 */
async function deleteTable(id) {
    if (!navigator.onLine) {
        showCustomAlert(
            '❌ Acción bloqueada: Debe estar conectado a internet para eliminar mesas.'
        );
        return;
    }

    const table = tables.find(
        t => Number(t.id) === Number(id)
    );

    if (!table) return;

    const hasItems = Array.isArray(table.items) && table.items.length > 0;
    const hasReceipts =
        Array.isArray(table.receipts) && table.receipts.length > 0;

    if (table.status === 'ocupada' || hasItems || hasReceipts) {
        showCustomAlert(
            'No se puede eliminar esta mesa porque tiene comandas, cuentas o recibos asociados.'
        );
        return;
    }

    const confirmed = await showCustomConfirm(
        `¿Desea eliminar definitivamente ${table.name}?`
    );

    if (!confirmed) return;

    const documentId = table._docId || `mesa_${table.id}`;
    const finishMutation = beginTableMutation(id);

    try {
        // Revalidar el estado dentro de una transacción para evitar
        // eliminar una mesa que otra sesión acaba de ocupar.
        await window.RestoposDB.runTransaction(
            async transaction => {
                const documentRef = window.db
                    .collection('mesas')
                    .doc(String(documentId));

                const snapshot = await transaction.get(documentRef);

                if (!snapshot.exists) {
                    throw new Error('La mesa ya no existe en Firebase.');
                }

                const cloudTable = snapshot.data();
                const cloudItems = Array.isArray(cloudTable.items)
                    ? cloudTable.items
                    : [];
                const cloudReceipts = Array.isArray(cloudTable.receipts)
                    ? cloudTable.receipts
                    : [];

                if (
                    cloudTable.status === 'ocupada' ||
                    cloudItems.length > 0 ||
                    cloudReceipts.length > 0
                ) {
                    throw new Error(
                        'La mesa recibió comandas o recibos y ya no se puede eliminar.'
                    );
                }

                transaction.delete(documentRef);
            }
        );

        finishMutation();
        tables = tables.filter(
            currentTable => Number(currentTable.id) !== Number(id)
        );

        if (Number(editingTableId) === Number(id)) {
            cancelEditTable();
        }

        appConfig.lastUpdated = Date.now();
        saveData();
        renderTablesAdmin();

        showCustomAlert(
            'Mesa eliminada definitivamente de Firebase.'
        );

    } catch (error) {
        finishMutation();

        console.error(
            'RESTOPOS: Error eliminando mesa de Firebase:',
            error.code,
            error.message
        );

        showCustomAlert(
            error.message ||
            'No se pudo eliminar la mesa. Verifique su conexión e inténtelo nuevamente.'
        );
    }
}
