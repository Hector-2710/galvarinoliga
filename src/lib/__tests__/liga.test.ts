import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetCollection = vi.fn();

vi.mock('astro:content', () => ({
	getCollection: mockGetCollection,
}));

const { calcularTabla, getGoleadores, normalizarNombre } = await import('../liga');

function setupMockData({
	partidos = [],
	ajustes = [],
	goles = [],
}: {
	partidos?: Record<string, unknown>[];
	ajustes?: { equipo: string; puntos: number; motivo?: string }[];
	goles?: { jugador: string; equipo: string; partido: string }[];
}) {
	const equipos = [
		{ id: 'club-a', data: { nombre: 'Club A', color_principal: '#111111' } },
		{ id: 'club-b', data: { nombre: 'Club B', color_principal: '#222222' } },
		{ id: 'club-c', data: { nombre: 'Club C', color_principal: '#333333' } },
	];

	const temporadas = [
		{
			id: '2026',
			data: {
				nombre: 'Temporada 2026',
				anio: 2026,
				activa: true,
				fecha_inicio: '2026-03-01',
				fecha_fin: '2026-12-01',
				ajustes,
			},
		},
	];

	const jornadas = [
		{
			id: 'fecha-1',
			data: {
				temporada: '2026',
				numero: 1,
				nombre: 'Fecha 1',
				fecha_inicio: '2026-03-01',
				fecha_fin: '2026-03-02',
				partidos,
			},
		},
	];

	const golesEntries = [
		{
			id: 'goles-2026',
			data: {
				temporada: '2026',
				goles,
			},
		},
	];

	mockGetCollection.mockImplementation(async (collection: string) => {
		switch (collection) {
			case 'equipos':
				return equipos;
			case 'temporadas':
				return temporadas;
			case 'jornadas':
				return jornadas;
			case 'goles':
				return golesEntries;
			default:
				return [];
		}
	});
}

describe('normalizarNombre', () => {
	it('elimina tildes, espacios extra y pasa a minúsculas', () => {
		expect(normalizarNombre('  José   Millán  ')).toBe('jose millan');
		expect(normalizarNombre('Ángel Ñancupil')).toBe('angel nancupil');
	});
});

describe('calcularTabla', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('calcula puntos, goles, diferencia y ordena por desempate', async () => {
		setupMockData({
			partidos: [
				{
					slug: 'p1',
					fecha: '2026-03-01',
					hora: '15:00',
					cancha: 'Estadio',
					equipo1: 'club-a',
					equipo2: 'club-b',
					goles1: 3,
					goles2: 1,
					estado: 'finalizado',
				},
				{
					slug: 'p2',
					fecha: '2026-03-01',
					hora: '17:00',
					cancha: 'Estadio',
					equipo1: 'club-b',
					equipo2: 'club-c',
					goles1: 1,
					goles2: 1,
					estado: 'finalizado',
				},
			],
		});

		const tabla = await calcularTabla();

		expect(tabla.map((f) => f.equipo.slug)).toEqual(['club-a', 'club-c', 'club-b']);
		expect(tabla[0]).toMatchObject({
			pos: 1,
			pj: 1,
			g: 1,
			e: 0,
			p: 0,
			gf: 3,
			gc: 1,
			dg: 2,
			pts: 3,
		});
		expect(tabla[1]).toMatchObject({
			pos: 2,
			pj: 1,
			g: 0,
			e: 1,
			p: 0,
			gf: 1,
			gc: 1,
			dg: 0,
			pts: 1,
		});
		expect(tabla[2]).toMatchObject({
			pos: 3,
			pj: 2,
			g: 0,
			e: 1,
			p: 1,
			gf: 2,
			gc: 4,
			dg: -2,
			pts: 1,
		});
	});

	it('ignora partidos pendientes, anulados y programados', async () => {
		setupMockData({
			partidos: [
				{
					slug: 'p-pendiente',
					fecha: '2026-03-01',
					hora: '15:00',
					cancha: 'Estadio',
					equipo1: 'club-a',
					equipo2: 'club-b',
					goles1: 2,
					goles2: 0,
					estado: 'pendiente',
				},
				{
					slug: 'p-anulado',
					fecha: '2026-03-01',
					hora: '17:00',
					cancha: 'Estadio',
					equipo1: 'club-b',
					equipo2: 'club-c',
					goles1: 1,
					goles2: 0,
					estado: 'anulado',
				},
			],
		});

		const tabla = await calcularTabla();
		for (const fila of tabla) {
			expect(fila.pj).toBe(0);
			expect(fila.pts).toBe(0);
		}
	});

	it('aplica ajustes de puntos de la temporada', async () => {
		setupMockData({
			partidos: [
				{
					slug: 'p1',
					fecha: '2026-03-01',
					hora: '15:00',
					cancha: 'Estadio',
					equipo1: 'club-a',
					equipo2: 'club-b',
					goles1: 1,
					goles2: 0,
					estado: 'finalizado',
				},
			],
			ajustes: [{ equipo: 'club-a', puntos: -3, motivo: 'Sanción' }],
		});

		const tabla = await calcularTabla();
		const clubA = tabla.find((f) => f.equipo.slug === 'club-a');
		expect(clubA?.pts).toBe(0);
		expect(clubA?.ajuste).toBe(-3);
	});
});

describe('getGoleadores', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('agrupa goles por club y nombre normalizado', async () => {
		setupMockData({
			partidos: [
				{
					slug: 'p1',
					fecha: '2026-03-01',
					hora: '15:00',
					cancha: 'Estadio',
					equipo1: 'club-a',
					equipo2: 'club-b',
					goles1: 2,
					goles2: 1,
					estado: 'finalizado',
				},
			],
			goles: [
				{ jugador: 'José Millán', equipo: 'club-a', partido: 'p1' },
				{ jugador: 'Jose Millan', equipo: 'club-a', partido: 'p1' },
				{ jugador: 'Pedro Pérez', equipo: 'club-b', partido: 'p1' },
			],
		});

		const goleadores = await getGoleadores();
		expect(goleadores).toHaveLength(2);
		expect(goleadores[0]).toMatchObject({ jugador: 'José Millán', goles: 2 });
		expect(goleadores[1]).toMatchObject({ jugador: 'Pedro Pérez', goles: 1 });
	});
});
