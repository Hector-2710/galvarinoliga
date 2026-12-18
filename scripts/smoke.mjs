import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const distDir = join(process.cwd(), 'dist');
const rutasCriticas = [
	'index.html',
	'tabla/index.html',
	'fixture/index.html',
	'estadisticas/index.html',
	'equipos/index.html',
];

let errores = 0;

for (const ruta of rutasCriticas) {
	const archivo = join(distDir, ruta);
	if (!existsSync(archivo)) {
		console.error(`Falta ruta crítica en dist/: ${ruta}`);
		errores++;
		continue;
	}
	const html = readFileSync(archivo, 'utf8');
	if (!html.includes('<html') || !html.includes('</html>')) {
		console.error(`HTML inválido o incompleto en dist/: ${ruta}`);
		errores++;
	}
}

if (errores > 0) {
	process.exit(1);
}

console.log(`Smoke test OK: ${rutasCriticas.length} rutas críticas verificadas en dist/.`);
