/* ========================================================== */
/* 5. PEDIDOS Y COMANDAS                                      */
/* ========================================================== */


/**
 * ==========================================================
 * ABRIR COMANDA DE MESA
 * Consulta mesas y productos desde Firebase Firestore,
 * valida los datos y prepara la pantalla de pedidos.
 * ==========================================================
 */
async function openTableOrder(id) {

    // Guardar el identificador de la mesa seleccionada.
    currentTableId = id;

    // Descargar mesas y productos directamente desde Firebase.
    try {

        console.log(
            'RESTOPOS: Cargando datos de la comanda desde Firebase...'
        );

        // Consultar mesas y productos simultáneamente.
        const [cloudTables, cloudProducts] = await Promise.all([
            window.RestoposDB.getAll('mesas'),
            window.RestoposDB.getAll('productos')
        ]);

        // Actualizar las mesas locales si Firebase devuelve un arreglo.
        if (Array.isArray(cloudTables)) {
            applyCloudTablesSnapshot(cloudTables);
        }

        // Actualizar los productos locales si Firebase devuelve un arreglo.
        if (Array.isArray(cloudProducts)) {
            products = cloudProducts;

            // Mantener compatibilidad con las listas de bebidas y adicionales.
            drinks = products.filter(product =>
                String(product.category || '').toLowerCase() === 'bebidas'
            );

            addons = products.filter(product =>
                String(product.category || '').toLowerCase() === 'adicionales'
            );
        }

        // Guardar los datos descargados en el almacenamiento local.
        saveData();

        console.log(
            'RESTOPOS: Datos de comanda cargados desde Firebase.',
            'Mesas:',
            tables.length,
            'Productos:',
            products.length
        );

    } catch (error) {

        // Conservar los datos locales si falla la consulta a Firebase.
        console.error(
            'RESTOPOS: Error cargando datos de comanda desde Firebase:',
            error.code,
            error.message
        );

        console.warn(
            'RESTOPOS: Se utilizarán los datos locales disponibles.'
        );
    }

    // Evitar que una consulta anterior abra una mesa distinta
    // si el usuario seleccionó otra mientras esperaba Firebase.
    if (String(currentTableId) !== String(id)) return;

    // Buscar la mesa seleccionada después de consultar Firebase.
    let table = tables.find(
        t => String(t.id) === String(id)
    );

    // Detener la operación si la mesa no existe.
    if (!table) {
        showCustomAlert('No se encontró la mesa seleccionada.');
        return;
    }

    // Adquirir el bloqueo exclusivo de la mesa para el mesero.
    try {

        const lockResult = await window.RestoposTableLock.acquire(table);

        // Incorporar a la mesa local los datos confirmados por Firebase.
        if (lockResult.table) {
            table.lockOwnerUid = lockResult.table.lockOwnerUid;
            table.lockOwnerName = lockResult.table.lockOwnerName;
            table.lockExpiresAt = lockResult.table.lockExpiresAt;
        }

    } catch (error) {

        // Cancelar la apertura si otro mesero tiene la mesa.
        currentTableId = null;

        console.error(
            'RESTOPOS: No se pudo adquirir el bloqueo de la mesa:',
            error.code,
            error.message
        );

        showCustomAlert(
            error.message ||
            'No se pudo abrir la mesa. Verifique la conexión e inténtelo nuevamente.'
        );

        return;
    }

    // Asegurar que las comandas tengan un arreglo válido.
    if (typeof table.items === 'string') {
        try {
            table.items = JSON.parse(table.items);
        } catch (error) {
            table.items = [];
        }
    }

    if (!Array.isArray(table.items)) {
        table.items = [];
    }

    // Asegurar que los recibos tengan un arreglo válido.
    if (typeof table.receipts === 'string') {
        try {
            table.receipts = JSON.parse(table.receipts);
        } catch (error) {
            table.receipts = [];
        }
    }

    if (!Array.isArray(table.receipts)) {
        table.receipts = [];
    }

    // Abrir la sección de pedidos.
    await showSection('order-section');

    if (String(currentTableId) !== String(id)) return;

    // Volver a buscar la mesa por si showSection actualizó los datos.
    table = tables.find(
        t => String(t.id) === String(id)
    );

    // Detener la operación si la mesa ya no está disponible.
    if (!table) return;

    // Preparar el título de la pantalla de pedidos.
    const title = `Pedido - ${table.name}`;

    // Actualizar los encabezados de la comanda.
    const orderTitle = document.getElementById('order-title');
    const titleEl = document.getElementById('orderTableTitle');

    if (orderTitle) {
        orderTitle.textContent = title;
    }

    if (titleEl) {
        titleEl.textContent = title;
    }

    // Seleccionar la categoría inicial de productos.
    filterPlusCategory('sopas');

    // Dibujar los productos y artículos de la comanda.
    renderPlusOrderItems();
}


/**
 * ==========================================================
 * MARCAR PEDIDO COMO RECOGIDO
 * Actualiza en Firebase los platos que ya fueron servidos
 * y confirma que el cliente los recogió.
 * ==========================================================
 */
async function markTablePickedUp() {
    const targetTableId = currentTableId;
    const table = tables.find(
        t => Number(t.id) === Number(targetTableId)
    );

    if (!table) return;

    if (!navigator.onLine) {
        showCustomAlert(
            'No hay conexión a internet. No se pudo marcar el pedido como recogido.'
        );
        return;
    }

    const documentId = table._docId || `mesa_${table.id}`;
    const finishMutation = beginTableMutation(targetTableId);
    let committedTable = null;

    try {
        committedTable = await window.RestoposDB.updateTable(
            documentId,
            cloudTable => {
                const cloudItems = Array.isArray(cloudTable.items)
                    ? cloudTable.items
                    : [];

                let changed = false;

                const updatedItems = cloudItems.map(item => {
                    if (item.sentToKitchen && item.served && !item.pickedUp) {
                        changed = true;
                        return { ...item, pickedUp: true };
                    }

                    return item;
                });

                return changed ? { items: updatedItems } : null;
            }
        );

        finishMutation(committedTable);

        appConfig.lastUpdated = Date.now();
        saveData();

        const readyBanner = document.getElementById('readyForPickupBanner');
        if (readyBanner) readyBanner.style.display = 'none';

        renderPlusOrderItems();
        showCustomAlert('Pedido marcado como recogido correctamente.');

    } catch (error) {
        finishMutation();

        console.error(
            'RESTOPOS: Error marcando pedido como recogido en Firebase:',
            error.code,
            error.message
        );

        showCustomAlert(
            'No se pudo marcar el pedido como recogido. Verifique su conexión e inténtelo nuevamente.'
        );
    }
}

/**
 * ==========================================================
 * NORMALIZAR CATEGORÍAS DE PRODUCTOS
 * Convierte los nombres de las categorías a valores
 * estandarizados para facilitar su clasificación y filtrado.
 * ==========================================================
 */
function normalizeCategory(cat) {
    if (!cat) return 'principales';
    const c = String(cat).toLowerCase().trim();
    if (c.includes('sopa') || c.includes('entrada')) return 'sopas';
    if (c.includes('principal') || c.includes('plato')) return 'principales';
    if (c.includes('bebida') || c.includes('jugo')) return 'bebidas';
    if (c.includes('adicional') || c.includes('extra')) return 'adicionales';
    return c;
}

/**
 * ==========================================================
 * VERIFICAR ESTADO DE ACTIVACIÓN DEL PRODUCTO
 * Determina si un producto está activo y disponible
 * para mostrarse en el catálogo de pedidos.
 * ==========================================================
 */
function isProductActive(p) {
    if (p.active === undefined || p.active === null) return true;
    if (typeof p.active === 'boolean') return p.active;
    const str = String(p.active).toLowerCase().trim();
    return !['false', 'inactivo', '0', 'no'].includes(str);
}

/**
 * ==========================================================
 * FILTRAR CATÁLOGO POR CATEGORÍA
 * Filtra los productos cargados en memoria según su categoría
 * normalizada y su estado de activación.
 * No realiza consultas adicionales a Firebase.
 * ==========================================================
 */

function filterPlusCategory(category, event) {
    currentPlusCategory = category;

    document.querySelectorAll('.plus-cat-btn').forEach(btn => {
        btn.style.background = '#ffffff';
        btn.classList.remove('active-cat');
    });

    if (event && event.currentTarget) {
        event.currentTarget.style.background = '#e2e8f0';
        event.currentTarget.classList.add('active-cat');
    } else {
        const firstBtn = document.querySelector('.plus-cat-btn');
        if (firstBtn) firstBtn.style.background = '#e2e8f0';
    }

    const catalogGrid = document.getElementById('plusCatalogGrid');
    if (!catalogGrid) return;

    catalogGrid.innerHTML = '';

    const targetCat = normalizeCategory(category);

    const itemsToDisplay = products.filter(p => {
        const prodCat = normalizeCategory(p.category);
        return prodCat === targetCat && isProductActive(p);
    });

    if (itemsToDisplay.length === 0) {
        catalogGrid.innerHTML = `
            <div style="
                grid-column: 1 / -1;
                text-align: center;
                font-size: 0.8rem;
                color: var(--text-secondary);
                padding: 1rem;
            ">
                No hay productos activos en esta categoría.
            </div>
        `;
        return;
    }

    // Configurar el catálogo para desplazamiento horizontal
    catalogGrid.style.display = 'grid';
    catalogGrid.style.gridTemplateRows = 'repeat(2, 55px)';
    catalogGrid.style.gridTemplateColumns = 'none';
    catalogGrid.style.gridAutoFlow = 'column';
    catalogGrid.style.gap = '8px';

    catalogGrid.style.width = '100%';
    catalogGrid.style.height = '126px';
    catalogGrid.style.maxHeight = '126px';
    catalogGrid.style.boxSizing = 'border-box';

    catalogGrid.style.overflowX = 'auto';
    catalogGrid.style.overflowY = 'hidden';
    catalogGrid.style.padding = '4px';
    catalogGrid.style.webkitOverflowScrolling = 'touch';
    catalogGrid.style.touchAction = 'pan-x';
    catalogGrid.style.justifyContent = 'start';
    catalogGrid.style.alignContent = 'start';

    // Calcular el ancho de cada columna según el espacio disponible
    const availableWidth = catalogGrid.clientWidth - 8;
    const columnWidth = Math.floor((availableWidth - 16) / 3);

    catalogGrid.style.gridAutoColumns = `${columnWidth}px`;

    // Crear los botones de platos
    itemsToDisplay.forEach(item => {
        const btn = document.createElement('div');

        btn.style.cssText = `
            background: #ffffff;
            border: 1px solid var(--border);
            border-radius: 6px;
            padding: 0.4rem;
            display: flex;
            flex-direction: column;
            justify-content: space-between;
            align-items: center;
            cursor: pointer;
            text-align: center;
            width: 100%;
            min-width: 0;
            height: 55px;
            box-sizing: border-box;
            overflow: hidden;
        `;

        const itemId = 'prod_' + item.id;

        btn.innerHTML = `
            <span style="
                font-size: 0.7rem;
                font-weight: bold;
                color: var(--text);
                overflow: hidden;
                text-overflow: ellipsis;
                display: -webkit-box;
                -webkit-line-clamp: 2;
                -webkit-box-orient: vertical;
                line-height: 1.1;
                width: 100%;
            ">${escapeHTML(item.name)}</span>

            <span style="
                font-size: 0.7rem;
                color: var(--primary);
                font-weight: bold;
            ">$${(Number(item.price) || 0).toLocaleString()}</span>
        `;

        btn.onclick = () => addProductDirectlyToOrder(itemId);

        catalogGrid.appendChild(btn);
    });

    // Comenzar mostrando los primeros platos
    catalogGrid.scrollLeft = 0;
}




/**
 * ==========================================================
 * AGREGAR PRODUCTO DIRECTAMENTE A LA COMANDA
 * Registra el producto en la mesa y guarda los cambios
 * directamente en Firebase Firestore.
 * ==========================================================
 */
async function addProductDirectlyToOrder(itemIdentifier) {
    const targetTableId = currentTableId;
    const table = tables.find(
        t => Number(t.id) === Number(targetTableId)
    );

    if (!table) return;

    if (!navigator.onLine) {
        showCustomAlert(
            'No hay conexión a internet. No se pudo agregar el producto.'
        );
        return;
    }

    const id = parseInt(
        String(itemIdentifier)
            .replace('prod_', '')
            .replace('drink_', '')
            .replace('addon_', ''),
        10
    );

    const product = products.find(p => Number(p.id) === id);
    if (!product) return;

    const orderItemData = {
        uid: `_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
        productId: product.id,
        name: product.name,
        finalPrice: Number(product.price) || 0,
        modifications: [],
        observation: '',
        kitchenChecked: false,
        billed: false,
        sentToKitchen: false,
        served: false,
        pickedUp: false
    };

    const documentId = table._docId || `mesa_${table.id}`;
    const finishMutation = beginTableMutation(targetTableId);
    let committedTable = null;

    try {
        committedTable = await window.RestoposDB.updateTable(
            documentId,
            cloudTable => {
                const currentItems = Array.isArray(cloudTable.items)
                    ? cloudTable.items
                    : [];

                return {
                    items: [...currentItems, orderItemData],
                    status: 'ocupada'
                };
            }
        );

        finishMutation(committedTable);

        appConfig.lastUpdated = Date.now();
        saveData();
        renderPlusOrderItems();

        console.log(
            'RESTOPOS: Producto agregado a la comanda en Firebase:',
            product.name
        );

    } catch (error) {
        finishMutation();

        console.error(
            'RESTOPOS: Error agregando producto a Firebase:',
            error.code,
            error.message
        );

        showCustomAlert(
            'No se pudo agregar el producto a la comanda. Verifique su conexión e inténtelo nuevamente.'
        );
    }
}


function renderPlusOrderItems() {
    const table = tables.find(t => t.id === currentTableId);
    const list = document.getElementById('plusOrderItemsList');
    if (!list || !table) return;

    list.innerHTML = '';
    let total = 0;

    if (table.items.length === 0) {
        list.innerHTML = '<p style="color: var(--text-secondary); text-align: center; padding: 1.5rem; font-size: 0.85rem;">No hay productos en esta mesa.</p>';
    } else {
        table.items.forEach((item, index) => {
            total += item.finalPrice;

            const row = document.createElement('div');
            row.style.cssText = "display: grid; grid-template-columns: 35px 2.2fr 2.5fr 40px; padding: 0.35rem 0.2rem; border-bottom: 1px solid var(--border); align-items: center; font-size: 0.8rem;";

            const isSentOrBilled = item.sentToKitchen || item.billed;
            const isCheckedAttr = (item.sentToKitchen || item.kitchenChecked) ? 'checked' : '';
            const disabledAttr = isSentOrBilled ? 'disabled' : '';

            let statusBadge = '';
            if (item.billed) {
                statusBadge = `<span style="font-size: 0.62rem; background: #e2e8f0; color: #475569; padding: 0.1rem 0.3rem; border-radius: 4px; font-weight: bold; margin-left: 6px; display: inline-block;">💳 Facturado</span>`;
            } else if (item.pickedUp) {
                statusBadge = `<span style="font-size: 0.62rem; background: #dcfce7; color: #15803d; padding: 0.1rem 0.3rem; border-radius: 4px; font-weight: bold; margin-left: 6px; display: inline-block;">✅ Servido</span>`;
            } else if (item.served) {
                statusBadge = `<span style="font-size: 0.62rem; background: #fef08a; color: #854d0e; padding: 0.1rem 0.3rem; border-radius: 4px; font-weight: bold; margin-left: 6px; display: inline-block;">🔔 Listo en Cocina</span>`;
            } else if (item.sentToKitchen) {
                statusBadge = `<span style="font-size: 0.62rem; background: #e0f2fe; color: #0369a1; padding: 0.1rem 0.3rem; border-radius: 4px; font-weight: bold; margin-left: 6px; display: inline-block;">🧑‍🍳 En Cocina</span>`;
            }

            row.innerHTML = `
                <div style="text-align: center;">
                    <input type="checkbox" ${isCheckedAttr} ${disabledAttr} onchange="updateItemKitchenCheck(${index}, this.checked)" style="width: 16px; height: 16px; cursor: pointer;">
                </div>
                <div style="padding-left: 2px; overflow: hidden;">
                    <strong style="font-size: 0.78rem; display: block; color: var(--text);">${escapeHTML(item.name)}</strong>
                    <div style="display: flex; align-items: center; flex-wrap: wrap;">
                        <span style="font-size: 0.7rem; color: var(--primary); font-weight: bold;">$${item.finalPrice.toLocaleString()}</span>
                        ${statusBadge}
                    </div>
                </div>
                <div style="padding: 0 2px;">
                    <input type="text" value="${escapeHTML(item.observation || '')}" ${disabledAttr} placeholder="Nota..." oninput="updateItemObservation(${index}, this.value)" style="width: 100%; padding: 0.25rem; font-size: 0.75rem; border: 1px solid var(--border); border-radius: 4px; box-sizing: border-box; background: ${isSentOrBilled ? '#f1f5f9' : 'var(--bg)'}; color: var(--text);">
                </div>
                <div style="text-align: center;">
                    <button onclick="removePlusOrderItem(${index})" class="action-btn" title="Eliminar" style="font-size: 0.9rem; background: none; border: none; cursor: ${isSentOrBilled ? 'not-allowed' : 'pointer'}; color: ${isSentOrBilled ? '#cbd5e1' : '#ef4444'};" ${disabledAttr}>🗑️</button>
                </div>
            `;
            list.appendChild(row);
        });
    }

    const orderTotalEl = document.getElementById('orderTotal');
    if (orderTotalEl) orderTotalEl.innerText = `$ ${total.toLocaleString()}`;

    // 💡 NUEVO: Controlar automáticamente si se muestra u oculta el banner de "Marcar como Recogido"
    const hasReadyItems = table.items.some(item => item.sentToKitchen && item.served && !item.pickedUp);
    let readyBanner = document.getElementById('readyForPickupBanner');

    if (readyBanner) {
        readyBanner.style.display = hasReadyItems ? 'block' : 'none';
    }
}



/**
 * ==========================================================
 * ACTUALIZAR SELECCIÓN DE PLATO PARA COCINA
 * Guarda en Firebase el estado del checkbox que utiliza
 * el mesero para seleccionar los platos que enviará a cocina.
 * ==========================================================
 */


async function updateItemKitchenCheck(index, isChecked) {
    const targetTableId = currentTableId;
    const table = tables.find(
        t => Number(t.id) === Number(targetTableId)
    );

    if (!table || !Array.isArray(table.items)) return;

    const item = table.items[index];
    if (!item) return;

    const itemUid = item.uid;
    const previousChecked = item.kitchenChecked === true;

    if (!itemUid) {
        showCustomAlert(
            'El producto no tiene un identificador único.'
        );
        return;
    }

    if (kitchenSendingTables[String(targetTableId)]) {
        renderPlusOrderItems();
        showCustomAlert(
            'La comanda se está enviando. Espere a que termine el proceso.'
        );
        return;
    }

    if (item.sentToKitchen || item.billed) {
        renderPlusOrderItems();
        return;
    }

    if (!navigator.onLine) {
        renderPlusOrderItems();
        showCustomAlert(
            'No hay conexión a internet. No se pudo actualizar la selección.'
        );
        return;
    }

    const finishMutation = beginTableMutation(targetTableId);
    let mutationFinished = false;

    const finish = record => {
        if (mutationFinished) return;
        mutationFinished = true;
        finishMutation(record || null);
    };

    try {
        // Actualización optimista protegida frente a snapshots entrantes.
        table.items = table.items.map((currentItem, currentIndex) =>
            currentIndex === index
                ? { ...currentItem, kitchenChecked: isChecked }
                : currentItem
        );

        saveData();
        renderPlusOrderItems();

        const previousSave =
            window.kitchenCheckSaveQueue || Promise.resolve();

        const currentSave = previousSave
            .catch(() => { })
            .then(async () => {
                const latestTable = tables.find(
                    t => Number(t.id) === Number(targetTableId)
                );

                if (!latestTable) {
                    throw new Error('No se encontró la mesa.');
                }

                const documentId =
                    latestTable._docId || `mesa_${latestTable.id}`;

                return window.RestoposDB.updateTable(
                    documentId,
                    cloudTable => {
                        const cloudItems = Array.isArray(cloudTable.items)
                            ? cloudTable.items
                            : [];

                        let itemUpdated = false;

                        const updatedCloudItems = cloudItems.map(cloudItem => {
                            if (cloudItem.uid !== itemUid) {
                                return cloudItem;
                            }

                            if (cloudItem.sentToKitchen || cloudItem.billed) {
                                throw new Error(
                                    'El producto ya fue enviado o facturado.'
                                );
                            }

                            itemUpdated = true;

                            return {
                                ...cloudItem,
                                kitchenChecked: isChecked
                            };
                        });

                        if (!itemUpdated) {
                            throw new Error(
                                'No se encontró el producto en Firebase.'
                            );
                        }

                        return { items: updatedCloudItems };
                    }
                );
            });

        // La cola compartida siempre debe quedar resuelta aunque falle
        // esta operación; el error se gestiona con la promesa original.
        window.kitchenCheckSaveQueue = currentSave.catch(() => { });

        const committedTable = await currentSave;
        finish(committedTable);

        console.log(
            'RESTOPOS: Selección guardada correctamente:',
            item.name,
            isChecked
        );

    } catch (error) {
        let latestCloudTable = null;

        console.error(
            'RESTOPOS: Error actualizando selección para cocina:',
            error.code,
            error.message
        );

        try {
            const latestTable = tables.find(
                t => Number(t.id) === Number(targetTableId)
            );

            if (latestTable) {
                const documentId =
                    latestTable._docId || `mesa_${latestTable.id}`;

                latestCloudTable = await window.RestoposDB.getById(
                    'mesas',
                    documentId
                );
            }
        } catch (syncError) {
            console.error(
                'RESTOPOS: No fue posible recuperar la mesa desde Firebase:',
                syncError
            );
        }

        if (!latestCloudTable) {
            const currentLocalTable = tables.find(
                t => Number(t.id) === Number(targetTableId)
            );

            if (currentLocalTable && Array.isArray(currentLocalTable.items)) {
                currentLocalTable.items = currentLocalTable.items.map(
                    currentItem => currentItem.uid === itemUid
                        ? { ...currentItem, kitchenChecked: previousChecked }
                        : currentItem
                );
            }
        }

        finish(latestCloudTable);
        if (String(currentTableId) === String(targetTableId)) {
            renderPlusOrderItems();
        }

        showCustomAlert(
            'No se pudo guardar la selección en Firebase. Se intentó recuperar el estado del servidor. Verifique su conexión.'
        );
    }
}




/**
 * ==========================================================
 * ACTUALIZAR OBSERVACIÓN DEL PLATO
 * Actualiza inmediatamente la observación en memoria
 * y programa su sincronización con Firebase después
 * de 700 ms sin nuevas modificaciones.
 * Registra las promesas de guardado para permitir que
 * el envío de comandas espere su sincronización.
 * ==========================================================
 */

function updateItemObservation(index, textValue) {
    const targetTableId = currentTableId;
    const table = tables.find(
        t => Number(t.id) === Number(targetTableId)
    );

    if (!table || !Array.isArray(table.items)) return;

    const item = table.items[index];
    if (!item) return;

    if (kitchenSendingTables[String(targetTableId)]) {
        renderPlusOrderItems();
        showCustomAlert(
            'La comanda se está enviando. Espere a que termine el proceso.'
        );
        return;
    }

    if (item.sentToKitchen || item.billed) {
        renderPlusOrderItems();
        return;
    }

    const itemUid = item.uid;

    if (!itemUid) {
        showCustomAlert(
            'El producto no tiene un identificador único.'
        );
        return;
    }

    const previousObservation = item.observation || '';
    const previousModifications = Array.isArray(item.modifications)
        ? [...item.modifications]
        : [];

    item.observation = textValue;
    item.modifications = textValue
        ? [`Nota: ${textValue}`]
        : [];

    saveData();

    const timerKey = `${targetTableId}_${itemUid}`;

    if (observationSaveTimers[timerKey]) {
        clearTimeout(observationSaveTimers[timerKey]);
    }

    // Mantener un único bloqueo por producto durante toda la edición
    // y el guardado, aunque el usuario escriba varias veces.
    if (!observationSaveReleases[timerKey]) {
        observationSaveReleases[timerKey] =
            beginTableMutation(targetTableId);
    }

    const releaseMutation = observationSaveReleases[timerKey];

    let timerId;

    const savePromise = new Promise(resolve => {
        timerId = setTimeout(async () => {
            let committedTable = null;
            let currentWrite = null;

            try {
                // Si ya existe una edición más reciente, esta ejecución
                // no debe guardar el texto anterior.
                if (observationSavePromises[timerKey] !== savePromise) {
                    return;
                }

                if (!navigator.onLine) {
                    throw new Error('No hay conexión a internet.');
                }

                const latestTable = tables.find(
                    t => Number(t.id) === Number(targetTableId)
                );

                if (!latestTable) {
                    throw new Error('No se encontró la mesa.');
                }

                const documentId =
                    latestTable._docId || `mesa_${latestTable.id}`;

                // Serializar escrituras del mismo producto para que una
                // observación antigua no pueda sobrescribir la más nueva.
                const previousWrite =
                    observationSaveWriteQueues[timerKey] || Promise.resolve();

                currentWrite = previousWrite
                    .catch(() => { })
                    .then(() => window.RestoposDB.updateTable(
                        documentId,
                        cloudTable => {
                            const cloudItems = Array.isArray(cloudTable.items)
                                ? cloudTable.items
                                : [];

                            let itemFound = false;

                            const updatedItems = cloudItems.map(cloudItem => {
                                if (cloudItem.uid !== itemUid) {
                                    return cloudItem;
                                }

                                if (cloudItem.sentToKitchen || cloudItem.billed) {
                                    throw new Error(
                                        'El producto ya fue enviado o facturado.'
                                    );
                                }

                                itemFound = true;

                                return {
                                    ...cloudItem,
                                    observation: textValue,
                                    modifications: textValue
                                        ? [`Nota: ${textValue}`]
                                        : []
                                };
                            });

                            if (!itemFound) {
                                throw new Error(
                                    'No se encontró el producto en Firebase.'
                                );
                            }

                            return { items: updatedItems };
                        }
                    ));

                observationSaveWriteQueues[timerKey] = currentWrite;
                committedTable = await currentWrite;

                console.log(
                    'RESTOPOS: Observación guardada en Firebase.',
                    item.name
                );

            } catch (error) {
                console.error(
                    'RESTOPOS: Error guardando observación:',
                    error.code,
                    error.message
                );

                // Recuperar el registro actual para no dejar una nota
                // local que Firebase no haya confirmado.
                try {
                    const latestTable = tables.find(
                        t => Number(t.id) === Number(targetTableId)
                    );

                    if (latestTable) {
                        const documentId =
                            latestTable._docId || `mesa_${latestTable.id}`;

                        committedTable = await window.RestoposDB.getById(
                            'mesas',
                            documentId
                        );
                    }
                } catch (syncError) {
                    console.error(
                        'RESTOPOS: No se pudo recuperar la observación:',
                        syncError
                    );
                }

                if (!committedTable) {
                    const currentLocalTable = tables.find(
                        t => Number(t.id) === Number(targetTableId)
                    );

                    if (currentLocalTable && Array.isArray(currentLocalTable.items)) {
                        currentLocalTable.items = currentLocalTable.items.map(
                            currentItem => currentItem.uid === itemUid
                                ? {
                                    ...currentItem,
                                    observation: previousObservation,
                                    modifications: previousModifications
                                }
                                : currentItem
                        );
                    }
                }

                showCustomAlert(
                    'No se pudo guardar la observación en Firebase. Verifique su conexión.'
                );

            } finally {
                if (observationSavePromises[timerKey] === savePromise) {
                    delete observationSavePromises[timerKey];
                    delete observationSaveTimers[timerKey];
                    delete observationSaveReleases[timerKey];

                    releaseMutation(committedTable);
                    if (String(currentTableId) === String(targetTableId)) {
                        renderPlusOrderItems();
                    }
                }

                if (
                    currentWrite &&
                    observationSaveWriteQueues[timerKey] === currentWrite
                ) {
                    delete observationSaveWriteQueues[timerKey];
                }

                resolve();
            }
        }, 700);

        observationSaveTimers[timerKey] = timerId;
    });

    observationSavePromises[timerKey] = savePromise;
}



/**
 * ==========================================================
 * ELIMINAR PRODUCTO DE LA COMANDA
 * Elimina el producto localmente y actualiza Firestore.
 * No permite eliminar platos enviados a cocina o facturados.
 * ==========================================================
 */
async function removePlusOrderItem(index) {
    const targetTableId = currentTableId;
    const table = tables.find(
        t => Number(t.id) === Number(targetTableId)
    );

    if (!table || !Array.isArray(table.items)) return;

    const item = table.items[index];
    if (!item) return;

    if (item.billed) {
        showCustomAlert('Este plato ya fue facturado.');
        return;
    }

    if (item.sentToKitchen) {
        showCustomAlert(
            'Este plato ya fue enviado a cocina y no se puede eliminar.'
        );
        return;
    }

    if (!navigator.onLine) {
        showCustomAlert(
            'No hay conexión a internet. No se pudo eliminar el producto.'
        );
        return;
    }

    const itemUid = item.uid;
    if (!itemUid) {
        showCustomAlert('El producto no tiene un identificador único.');
        return;
    }

    const documentId = table._docId || `mesa_${table.id}`;
    const finishMutation = beginTableMutation(targetTableId);
    let committedTable = null;

    try {
        committedTable = await window.RestoposDB.updateTable(
            documentId,
            cloudTable => {
                const cloudItems = Array.isArray(cloudTable.items)
                    ? cloudTable.items
                    : [];

                const cloudItem = cloudItems.find(
                    currentItem => currentItem.uid === itemUid
                );

                if (!cloudItem) {
                    throw new Error('El producto ya no existe en la mesa.');
                }

                if (cloudItem.sentToKitchen || cloudItem.billed) {
                    throw new Error(
                        'El producto ya fue enviado o facturado y no se puede eliminar.'
                    );
                }

                const updatedItems = cloudItems.filter(
                    currentItem => currentItem.uid !== itemUid
                );

                const receipts = Array.isArray(cloudTable.receipts)
                    ? cloudTable.receipts
                    : [];

                return {
                    items: updatedItems,
                    status:
                        updatedItems.length === 0 && receipts.length === 0
                            ? 'libre'
                            : 'ocupada'
                };
            }
        );

        finishMutation(committedTable);

        appConfig.lastUpdated = Date.now();
        saveData();
        renderPlusOrderItems();

        console.log(
            'RESTOPOS: Producto eliminado de la comanda en Firebase.'
        );

    } catch (error) {
        finishMutation();

        console.error(
            'RESTOPOS: Error eliminando producto de Firebase:',
            error.code,
            error.message
        );

        showCustomAlert(
            error.message ||
            'No se pudo eliminar el producto. Verifique la conexión e inténtelo nuevamente.'
        );
    }
}
