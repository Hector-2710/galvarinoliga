/**
 * Mide tiempos de carga del sitio ya compilado en dist/.
 *
 *   pnpm build
 *   pnpm perf
 *   pnpm perf --label sin-textura --out perf/sin-textura.json --port 4400
 *
 * Contra un preview que ya está corriendo:
 *   pnpm perf --base http://127.0.0.1:4321 --label actual --out perf/actual.json
 *
 * Perfiles: móvil 390×844, CPU 4×, Slow 4G (1.6 Mbps / 750 Kbps / 150 ms)
 * y escritorio 1366×768 sin límite. Tres pasadas; se guarda la mediana.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright';

const PAGINAS = ['/', '/fixture', '/tabla', '/equipos'];
const PASADAS_POR_DEFECTO = 3;

/** Slow 4G de DevTools: 1.6 Mbps de bajada, 750 Kbps de subida, 150 ms de latencia. */
const SLOW_4G = {
	offline: false,
	downloadThroughput: (1.6 * 1024 * 1024) / 8,
	uploadThroughput: (750 * 1024) / 8,
	latency: 150,
};

const PERFILES = [
	{
		id: 'mobile',
		nombre: 'móvil',
		viewport: { width: 390, height: 844 },
		deviceScaleFactor: 2,
		isMobile: true,
		hasTouch: true,
		cpu: 4,
		red: SLOW_4G,
	},
	{
		id: 'desktop',
		nombre: 'escritorio',
		viewport: { width: 1366, height: 768 },
		deviceScaleFactor: 1,
		isMobile: false,
		hasTouch: false,
		cpu: 1,
		red: null,
	},
];

function ayuda() {
	console.log(`Uso: node scripts/perf.mjs [opciones]

  --base URL     No levanta preview; mide esa origen (sin barra final)
  --port N       Puerto del preview que levanta el script (libre si se omite)
  --label TEXTO  Nombre de la corrida en el JSON (actual)
  --out RUTA     Archivo de salida (perf/latest.json)
  --runs N       Pasadas por página y perfil (3)
`);
}

function parseArgs(argv) {
	const opts = {
		base: '',
		port: 0,
		label: 'actual',
		out: 'perf/latest.json',
		runs: PASADAS_POR_DEFECTO,
		help: false,
	};
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		const next = argv[i + 1];
		if (arg === '--help' || arg === '-h') {
			opts.help = true;
		} else if (arg === '--base' && next) {
			opts.base = next.replace(/\/$/, '');
			i++;
		} else if (arg === '--port' && next) {
			opts.port = Number(next);
			i++;
		} else if (arg === '--label' && next) {
			opts.label = next;
			i++;
		} else if (arg === '--out' && next) {
			opts.out = next;
			i++;
		} else if (arg === '--runs' && next) {
			opts.runs = Number(next);
			i++;
		} else {
			throw new Error(`Argumento desconocido: ${arg}`);
		}
	}
	if (!Number.isInteger(opts.runs) || opts.runs < 1) {
		throw new Error('--runs tiene que ser un entero mayor a 0');
	}
	if (opts.port && (!Number.isInteger(opts.port) || opts.port < 1)) {
		throw new Error('--port tiene que ser un entero mayor a 0');
	}
	return opts;
}

function mediana(valores) {
	const validos = valores.filter((valor) => Number.isFinite(valor)).sort((a, b) => a - b);
	if (validos.length === 0) return null;
	const medio = Math.floor(validos.length / 2);
	if (validos.length % 2 === 1) return validos[medio];
	return (validos[medio - 1] + validos[medio]) / 2;
}

function redondear(valor, decimales = 1) {
	if (!Number.isFinite(valor)) return null;
	const factor = 10 ** decimales;
	return Math.round(valor * factor) / factor;
}

function moda(valores) {
	const conteo = new Map();
	for (const valor of valores) {
		if (!valor) continue;
		conteo.set(valor, (conteo.get(valor) ?? 0) + 1);
	}
	let mejor = null;
	let max = 0;
	for (const [valor, cantidad] of conteo) {
		if (cantidad > max) {
			mejor = valor;
			max = cantidad;
		}
	}
	return mejor;
}

function rutaDe(url) {
	try {
		const parsed = new URL(url);
		return `${parsed.pathname}${parsed.search}`;
	} catch {
		return url;
	}
}

function puertoLibre() {
	return new Promise((resolve, reject) => {
		const servidor = net.createServer();
		servidor.once('error', reject);
		servidor.listen(0, '127.0.0.1', () => {
			const direccion = servidor.address();
			const port = typeof direccion === 'object' && direccion ? direccion.port : 0;
			servidor.close(() => resolve(port));
		});
	});
}

function esperarPreview(url, child, errores) {
	const limite = Date.now() + 30_000;
	return new Promise((resolve, reject) => {
		const intentar = async () => {
			if (child.exitCode != null) {
				reject(new Error(`astro preview terminó antes de responder.\n${errores.join('')}`));
				return;
			}
			try {
				const respuesta = await fetch(url, { redirect: 'follow' });
				if (respuesta.status < 500) {
					resolve();
					return;
				}
			} catch {
				// todavía no escucha
			}
			if (Date.now() > limite) {
				reject(new Error(`astro preview no respondió en ${url}.\n${errores.join('')}`));
				return;
			}
			setTimeout(intentar, 250);
		};
		intentar();
	});
}

function levantarPreview(port) {
	const errores = [];
	const astroBin = join(process.cwd(), 'node_modules', 'astro', 'bin', 'astro.mjs');
	const child = spawn(
		process.execPath,
		[astroBin, 'preview', '--port', String(port), '--host', '127.0.0.1'],
		{ stdio: ['ignore', 'pipe', 'pipe'] },
	);
	const guardar = (chunk) => {
		errores.push(String(chunk));
		if (errores.length > 40) errores.shift();
	};
	child.stdout?.on('data', guardar);
	child.stderr?.on('data', guardar);
	const base = `http://127.0.0.1:${port}`;
	return {
		base,
		listo: esperarPreview(base, child, errores),
		cerrar() {
			if (child.exitCode != null) return;
			child.kill('SIGTERM');
		},
	};
}

function instalarObservadores() {
	const estado = { lcp: null, cls: 0, longTasks: [] };
	window.__perfLiga = estado;

	const observar = (tipo, alEntrar) => {
		try {
			new PerformanceObserver((lista) => {
				alEntrar(lista.getEntries());
			}).observe({ type: tipo, buffered: true });
		} catch {
			// el navegador no expone esta entrada
		}
	};

	observar('largest-contentful-paint', (entradas) => {
		const ultima = entradas.at(-1);
		if (!ultima) return;
		const el = ultima.element;
		const clase = typeof el?.className === 'string' ? el.className : '';
		let texto = '';
		if (el && 'innerText' in el) {
			texto = String(el.textContent || '')
				.trim()
				.slice(0, 40);
		}
		estado.lcp = {
			time: ultima.startTime,
			size: ultima.size,
			url: ultima.url || '',
			tag: el?.tagName || '',
			className: clase,
			texto,
		};
	});

	observar('layout-shift', (entradas) => {
		for (const entrada of entradas) {
			if (!entrada.hadRecentInput) estado.cls += entrada.value;
		}
	});

	observar('longtask', (entradas) => {
		for (const entrada of entradas) {
			estado.longTasks.push({ start: entrada.startTime, duration: entrada.duration });
		}
	});
}

function resumirTareas(tareas) {
	const total = tareas.reduce((acc, tarea) => acc + tarea.duration, 0);
	return { count: tareas.length, total: redondear(total) ?? 0 };
}

async function medirPagina(browser, base, ruta, perfil) {
	const context = await browser.newContext({
		viewport: perfil.viewport,
		deviceScaleFactor: perfil.deviceScaleFactor,
		isMobile: perfil.isMobile,
		hasTouch: perfil.hasTouch,
	});
	await context.addInitScript(instalarObservadores);
	const page = await context.newPage();
	page.setDefaultNavigationTimeout(90_000);
	const cdp = await context.newCDPSession(page);
	await cdp.send('Network.enable');
	await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
	await cdp.send('Emulation.setCPUThrottlingRate', { rate: perfil.cpu });
	if (perfil.red) {
		await cdp.send('Network.emulateNetworkConditions', perfil.red);
	}

	try {
		await page.goto(`${base}${ruta}`, { waitUntil: 'load', timeout: 90_000 });
		await page.evaluate(() =>
			Promise.race([
				document.fonts?.ready ?? Promise.resolve(),
				new Promise((resolve) => setTimeout(resolve, 8000)),
			]),
		);
		await page.evaluate(
			() =>
				new Promise((resolve) => {
					requestAnimationFrame(() => requestAnimationFrame(resolve));
				}),
		);

		const carga = await page.evaluate(() => {
			const nav = performance.getEntriesByType('navigation')[0];
			const pinturas = performance.getEntriesByType('paint');
			const fcp = pinturas.find((entrada) => entrada.name === 'first-contentful-paint');
			const estado = window.__perfLiga;
			return {
				ttfb: nav ? nav.responseStart : null,
				fcp: fcp ? fcp.startTime : null,
				dcl: nav ? nav.domContentLoadedEventEnd : null,
				load: nav ? nav.loadEventEnd : null,
				lcp: estado?.lcp ?? null,
				cls: estado?.cls ?? 0,
				longTasks: estado?.longTasks?.map((tarea) => ({ ...tarea })) ?? [],
			};
		});

		const scroll = await page.evaluate(
			() =>
				new Promise((resolve) => {
					const frames = [];
					const inicio = performance.now();
					let anterior = inicio;
					const maximo = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
					const estado = window.__perfLiga;
					const longTaskStart = estado?.longTasks.length ?? 0;
					const comportamientoOriginal = document.documentElement.style.scrollBehavior;
					document.documentElement.style.scrollBehavior = 'auto';
					const cerrar = () => {
						if (comportamientoOriginal) {
							document.documentElement.style.scrollBehavior = comportamientoOriginal;
						} else {
							document.documentElement.style.removeProperty('scroll-behavior');
						}
						const ordenados = [...frames].sort((a, b) => a - b);
						const percentil = (q) =>
							ordenados[Math.min(ordenados.length - 1, Math.floor(q * (ordenados.length - 1)))] ??
							0;
						const suma = frames.reduce((acc, valor) => acc + valor, 0);
						resolve({
							startedAt: inicio,
							longTaskStart,
							longTaskEnd: estado?.longTasks.length ?? longTaskStart,
							frames: frames.length,
							avg: frames.length ? suma / frames.length : 0,
							p95: percentil(0.95),
							max: ordenados.at(-1) ?? 0,
						});
					};
					const cuadro = (ahora) => {
						frames.push(ahora - anterior);
						anterior = ahora;
						const avance = Math.min(1, (ahora - inicio) / 1600);
						window.scrollTo(0, maximo * avance);
						if (avance < 1) {
							requestAnimationFrame(cuadro);
							return;
						}
						cerrar();
					};
					requestAnimationFrame(cuadro);
				}),
		);

		await page.evaluate(() =>
			Promise.race([
				Promise.all(
					[...document.images].map(async (img) => {
						if (img.complete) return;
						try {
							await img.decode();
						} catch {
							// sigue aunque el archivo falle
						}
					}),
				),
				new Promise((resolve) => setTimeout(resolve, 20_000)),
			]),
		);

		const despues = await page.evaluate((scrollInicio) => {
			const estado = window.__perfLiga;
			const loading = new Map();
			for (const img of document.images) {
				const origen = img.currentSrc || img.src;
				if (!origen) continue;
				loading.set(new URL(origen, location.href).pathname, img.loading || 'auto');
			}
			const imagenes = performance
				.getEntriesByType('resource')
				.filter((entrada) => {
					if (entrada.name.startsWith('data:')) return false;
					if (entrada.initiatorType === 'img' || entrada.initiatorType === 'image') return true;
					return /\.(png|jpe?g|webp|gif|svg|avif)(\?|$)/i.test(entrada.name);
				})
				.map((entrada) => {
					const url = new URL(entrada.name, location.href);
					const path = `${url.pathname}${url.search}`;
					return {
						url: path,
						loading: loading.get(url.pathname) || '',
						phase: entrada.startTime < scrollInicio ? 'inicial' : 'tras-scroll',
						start: entrada.startTime,
						duration: entrada.duration,
						transferSize: entrada.transferSize,
						decodedBodySize: entrada.decodedBodySize,
					};
				});
			return {
				cls: estado?.cls ?? 0,
				longTasks: estado?.longTasks?.map((tarea) => ({ ...tarea })) ?? [],
				imagenes,
			};
		}, scroll.startedAt);

		const tareasCarga = resumirTareas(carga.longTasks);
		const tareasScroll = resumirTareas(
			despues.longTasks.slice(scroll.longTaskStart, scroll.longTaskEnd),
		);

		return {
			ttfb: carga.ttfb,
			fcp: carga.fcp,
			lcp: carga.lcp?.time ?? null,
			lcpDetalle: carga.lcp,
			dcl: carga.dcl,
			load: carga.load,
			cls: carga.cls,
			longTasks: tareasCarga,
			scroll: {
				frames: scroll.frames,
				avg: scroll.avg,
				p95: scroll.p95,
				max: scroll.max,
				longTasks: tareasScroll,
			},
			images: despues.imagenes,
		};
	} finally {
		await context.close();
	}
}

async function medirConReintento(browser, base, ruta, perfil) {
	try {
		return await medirPagina(browser, base, ruta, perfil);
	} catch (error) {
		const mensaje = error instanceof Error ? error.message : String(error);
		console.warn(`  reintento tras error: ${mensaje.split('\n')[0]}`);
		return medirPagina(browser, base, ruta, perfil);
	}
}

function describirLcp(lcp) {
	if (!lcp) return null;
	const partes = [];
	if (lcp.tag) {
		const clase = lcp.className?.split(/\s+/).find(Boolean);
		partes.push(clase ? `${lcp.tag}.${clase}` : lcp.tag);
	}
	if (lcp.url) partes.push(rutaDe(lcp.url));
	else if (lcp.texto) partes.push(lcp.texto);
	return partes.join(' ') || null;
}

function agregarImagenes(muestras) {
	const porUrl = new Map();
	for (const muestra of muestras) {
		for (const imagen of muestra.images) {
			const lista = porUrl.get(imagen.url) ?? [];
			lista.push(imagen);
			porUrl.set(imagen.url, lista);
		}
	}
	return [...porUrl.entries()]
		.map(([url, lista]) => ({
			url,
			loading: moda(lista.map((imagen) => imagen.loading)) ?? '',
			phase: moda(lista.map((imagen) => imagen.phase)) ?? '',
			start: redondear(mediana(lista.map((imagen) => imagen.start))),
			duration: redondear(mediana(lista.map((imagen) => imagen.duration))),
			transferSize: Math.round(mediana(lista.map((imagen) => imagen.transferSize)) ?? 0),
			decodedBodySize: Math.round(mediana(lista.map((imagen) => imagen.decodedBodySize)) ?? 0),
		}))
		.sort((a, b) => (b.duration ?? 0) - (a.duration ?? 0));
}

function agregarPerfil(muestras) {
	const cercana = (clave) => {
		const media = mediana(muestras.map((muestra) => muestra[clave]));
		if (media == null) return null;
		return muestras.reduce((mejor, muestra) => {
			if (!Number.isFinite(muestra[clave])) return mejor;
			if (!mejor) return muestra;
			return Math.abs(muestra[clave] - media) < Math.abs(mejor[clave] - media) ? muestra : mejor;
		}, null);
	};
	const muestraLcp = cercana('lcp');
	return {
		ttfb: redondear(mediana(muestras.map((muestra) => muestra.ttfb))),
		fcp: redondear(mediana(muestras.map((muestra) => muestra.fcp))),
		lcp: redondear(mediana(muestras.map((muestra) => muestra.lcp))),
		lcpElement: describirLcp(muestraLcp?.lcpDetalle),
		dcl: redondear(mediana(muestras.map((muestra) => muestra.dcl))),
		load: redondear(mediana(muestras.map((muestra) => muestra.load))),
		cls: redondear(mediana(muestras.map((muestra) => muestra.cls)), 4),
		longTasks: {
			count: Math.round(mediana(muestras.map((muestra) => muestra.longTasks.count)) ?? 0),
			total: redondear(mediana(muestras.map((muestra) => muestra.longTasks.total))),
		},
		scroll: {
			frames: Math.round(mediana(muestras.map((muestra) => muestra.scroll.frames)) ?? 0),
			avg: redondear(mediana(muestras.map((muestra) => muestra.scroll.avg))),
			p95: redondear(mediana(muestras.map((muestra) => muestra.scroll.p95))),
			max: redondear(mediana(muestras.map((muestra) => muestra.scroll.max))),
			longTasks: {
				count: Math.round(mediana(muestras.map((muestra) => muestra.scroll.longTasks.count)) ?? 0),
				total: redondear(mediana(muestras.map((muestra) => muestra.scroll.longTasks.total))),
			},
		},
		images: agregarImagenes(muestras),
	};
}

function celda(valor, ancho) {
	if (valor == null || !Number.isFinite(valor)) return '—'.padStart(ancho);
	return String(Math.round(valor)).padStart(ancho);
}

function esVisualDeContenido(url) {
	return url.startsWith('/images/') || url.startsWith('/banner') || url.startsWith('/logo');
}

function imprimir(informe) {
	console.log(`\nGalvarino Liga — ${informe.label}`);
	console.log(`Base: ${informe.base}   Pasadas: ${informe.runs} (mediana)\n`);
	const encabezado = [
		'Página'.padEnd(12),
		'Perfil'.padEnd(12),
		'TTFB'.padStart(6),
		'FCP'.padStart(6),
		'LCP'.padStart(6),
		'DCL'.padStart(6),
		'Load'.padStart(6),
		'CLS'.padStart(8),
		'Tareas'.padStart(7),
		'Scroll'.padStart(7),
	].join(' ');
	console.log(encabezado);
	console.log('-'.repeat(encabezado.length));
	for (const pagina of informe.pages) {
		for (const perfil of PERFILES) {
			const datos = pagina.profiles[perfil.id];
			if (!datos || datos.error) {
				console.log(`${pagina.path.padEnd(12)} ${perfil.nombre.padEnd(12)} error`);
				continue;
			}
			const cls = datos.cls == null ? '—'.padStart(8) : datos.cls.toFixed(3).padStart(8);
			console.log(
				[
					pagina.path.padEnd(12),
					perfil.nombre.padEnd(12),
					celda(datos.ttfb, 6),
					celda(datos.fcp, 6),
					celda(datos.lcp, 6),
					celda(datos.dcl, 6),
					celda(datos.load, 6),
					cls,
					celda(datos.longTasks.total, 7),
					celda(datos.scroll.p95, 7),
				].join(' '),
			);
			if (datos.lcpElement) {
				console.log(`${''.padEnd(12)} LCP: ${datos.lcpElement}`);
			}
		}
	}

	console.log('\nImágenes (ms de red, mediana). Scroll p95 es el frame más lento al desplazar.\n');
	for (const pagina of informe.pages) {
		for (const perfil of PERFILES) {
			const datos = pagina.profiles[perfil.id];
			if (!datos?.images) continue;
			const visibles = datos.images.filter((imagen) => esVisualDeContenido(imagen.url));
			if (visibles.length === 0) continue;
			console.log(`${pagina.path} · ${perfil.nombre}`);
			for (const imagen of visibles) {
				const kb = Math.round((imagen.decodedBodySize || 0) / 1024);
				const fase = imagen.phase === 'tras-scroll' ? 'scroll' : 'inicial';
				const lazy = imagen.loading === 'lazy' ? 'lazy' : imagen.loading || 'auto';
				console.log(
					`  ${String(Math.round(imagen.duration ?? 0)).padStart(5)} ms  ${String(kb).padStart(4)} KB  ${fase.padEnd(8)} ${lazy.padEnd(6)} ${imagen.url}`,
				);
			}
		}
	}
	console.log(`\nGuardado en ${informe.out}`);
}

async function main() {
	const opts = parseArgs(process.argv.slice(2));
	if (opts.help) {
		ayuda();
		return;
	}

	let preview = null;
	let browser = null;
	let base = opts.base;
	const pages = [];
	try {
		if (!base) {
			if (!existsSync(join(process.cwd(), 'dist', 'index.html'))) {
				console.error('No hay dist/. Corre pnpm build antes de pnpm perf.');
				process.exitCode = 1;
				return;
			}
			const port = opts.port || (await puertoLibre());
			preview = levantarPreview(port);
			base = preview.base;
			console.log(`Preview en ${base}`);
			await preview.listo;
		}

		browser = await chromium.launch({ headless: true });
		for (const ruta of PAGINAS) {
			const profiles = {};
			for (const perfil of PERFILES) {
				const muestras = [];
				for (let pasada = 1; pasada <= opts.runs; pasada++) {
					console.log(`${ruta} · ${perfil.nombre} · ${pasada}/${opts.runs}`);
					muestras.push(await medirConReintento(browser, base, ruta, perfil));
				}
				profiles[perfil.id] = agregarPerfil(muestras);
			}
			pages.push({ path: ruta, profiles });
		}
	} finally {
		await browser?.close();
		preview?.cerrar();
	}

	if (pages.length === 0) return;

	const informe = {
		label: opts.label,
		base,
		runs: opts.runs,
		generatedAt: new Date().toISOString(),
		out: opts.out,
		pages,
	};
	mkdirSync(dirname(opts.out), { recursive: true });
	writeFileSync(opts.out, `${JSON.stringify(informe, null, 2)}\n`);
	imprimir(informe);
}

main().catch((error) => {
	const mensaje = error instanceof Error ? error.message : String(error);
	if (mensaje.includes("Executable doesn't exist") || mensaje.includes('browserType.launch')) {
		console.error(
			'Falta Chromium de Playwright. Instálalo con: pnpm exec playwright install chromium',
		);
	}
	console.error(mensaje);
	process.exit(1);
});
