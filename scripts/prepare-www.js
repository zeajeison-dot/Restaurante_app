
const fs = require('fs');
const path = require('path');

const root = process.cwd();
const output = path.join(root, 'www');

const files = [
    'index.html',
    'styles.css',
    'app.js',
    'manifest.json',
    'sw.js'
];

const folders = [
    'js',
    'icons'
];

// Crear la carpeta www desde cero.
fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });

// Copiar archivos principales.
for (const file of files) {
    const source = path.join(root, file);

    if (!fs.existsSync(source)) {
        throw new Error(`No se encontró el archivo: ${file}`);
    }

    fs.copyFileSync(
        source,
        path.join(output, file)
    );

    console.log(`Archivo copiado: ${file}`);
}

// Copiar carpetas completas.
for (const folder of folders) {
    const source = path.join(root, folder);

    if (!fs.existsSync(source)) {
        throw new Error(`No se encontró la carpeta: ${folder}`);
    }

    fs.cpSync(
        source,
        path.join(output, folder),
        { recursive: true }
    );

    console.log(`Carpeta copiada: ${folder}`);
}

console.log('RESTOPOS: carpeta www preparada correctamente.');
