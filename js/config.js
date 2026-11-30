
/**
 * ==========================================================
 * RESTOPOS - CONFIGURACIÓN GLOBAL
 * Variables compartidas por los módulos de la aplicación
 * ==========================================================
 */

//const WEB_APP_URL = "https://script.google.com/macros/s/AKfycbzhezTR3M0sdvL83xWy8EwUrHfIpmG841DT0kd85rzuYaCB4iauIvDNoON8xIdjW93XmA/exec";

let tables = [];
let users = [];
let addons = [];
let products = [];
let drinks = [];
let salesHistory = [];

let appConfig = {
    waiterAlarmInterval: 20,
    waiterCanGenerateReceipt: true,

    // Configuración de tiempos y alarmas de cocina.
    kitchenEntryTimerMinutes: 5,
    kitchenEntryAlarmPercent: 25,
    kitchenMainTimerMinutes: 15,
    kitchenMainAlarmPercent: 25,

    lastUpdated: Date.now()
};

let currentTableId = null;
let editingProductId = null;
let editingDrinkId = null;
let editingAddonId = null;
let editingTableId = null;
let editingUserId = null;

let currentPlusCategory = 'sopas';

let kitchenInterval = null;
let kitchenCloudPollInterval = null;
let kitchenFirestoreUnsubscribe = null;
// Listener independiente para la configuración de cocina.
let kitchenConfigUnsubscribe = null;
let tablesRefreshInterval = null;
let navigationRequestId = 0;

let lastKitchenAlarmTime = 0;
let lastWaiterAlarmTime = 0;
// Temporizadores para guardar observaciones de platos en Firebase.
let observationSaveTimers = {};
// Promesas de guardado de observaciones pendientes.
let observationSavePromises = {};
// Cola de escrituras de observaciones por producto.
let observationSaveWriteQueues = {};
// Liberadores de protección por mesa para observaciones pendientes.
let observationSaveReleases = {};
// Bloqueo de envío por mesa mientras se despacha una comanda.
let kitchenSendingTables = {};
