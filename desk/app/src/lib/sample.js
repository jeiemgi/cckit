// Sample data for the prototype build (`vite build --mode proto`): the shape the desk's API returns,
// with rounds of one topic linked by `replaces`. Titles are generic examples.
const opt = (label, detail, pros = [], cons = []) => ({ label, detail, pros, cons });

const game = (round, extra = {}) => ({
  id: `game-${round}`,
  topic: 'game',
  round,
  kind: 'plan_draft',
  title: `Juego de preguntas · ronda ${round}`,
  author: 'Claude',
  from: 'Hilo «Juego de preguntas»',
  created_at: new Date(Date.now() - (11 - round) * 36e5).toISOString(),
  why: 'Ya incluye tus notas de la ronda anterior. Revisa cada pantalla en el prototipo y elige; lo que dejes sin contestar se queda para la siguiente ronda.',
  items: [
    { id: 'pregunta', label: 'Pantalla de pregunta', body: 'Arriba de la pregunta aparece un objeto grande de la materia. Las respuestas van en cuatro botones de ancho completo.', options: [opt('Así está bien', 'Construyo la pantalla como en el prototipo.'), opt('Ajustar', 'Dime qué cambio en la nota.')] },
    { id: 'tablero', label: 'Tablero en camino', body: 'Un solo camino vertical. Las casillas suben en orden mientras la cámara baja hasta tu ficha.', options: [opt('Así está bien', 'Construyo el tablero como en el prototipo.'), opt('Ajustar', 'Dime qué cambio en la nota.')] },
    { id: 'online', label: 'Dónde correr el juego en línea', body: 'Creas una sala de 2 a 5 jugadores, invitas con un enlace y juegan por turnos.', options: [opt('Cloudflare (recomendado)', 'Corre junto a la mesa, sin servidor aparte.', ['Sin costo extra en este tamaño.'], ['Hay que aprender su modelo de salas.']), opt('Servidor aparte, $7 USD al mes', 'Un servicio web que siempre está prendido.', ['Más fácil de depurar.'], ['Cuesta $7 USD al mes.']), opt('Todavía no', 'El juego en línea espera.')] },
    { id: 'invitados', label: 'Cuentas e invitados', body: 'El anfitrión entra con su cuenta para ganar puntos; los invitados, solo con su nombre.', options: [opt('Anfitrión con cuenta, invitados con nombre', 'Recomendado.'), opt('Todos con cuenta', 'Cada jugador inicia sesión.'), opt('Nadie con cuenta', 'Nadie guarda puntos.')] },
    { id: 'issue', label: '¿Preparo el plan para construirlo?', body: 'Si dices que sí, preparo el plan como tarjeta para que lo apruebes antes de construir.', options: [opt('Sí, prepáralo'), opt('Todavía no, sigue el prototipo')], final: true },
  ],
  prototype: samplePrototype,
  prototype_item: 'tablero',
  answers: [],
  ...extra,
});

// Two drawn screens, so the prototype has images to mark.
const screen = (w, h, rows) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" font-family="sans-serif"><rect width="100%" height="100%" fill="#f4f2ec"/><text x="32" y="56" font-size="24" font-weight="700" fill="#18181b">Lista de cursos</text><rect x="24" y="84" width="${w - 48}" height="${rows * 64 + 24}" rx="8" fill="#fff"/>${Array.from({ length: rows }, (_, i) => `<text x="48" y="${132 + i * 64}" font-size="17" fill="#3f3f46">Curso de ejemplo ${i + 1}</text><rect x="${w - 148}" y="${110 + i * 64}" width="92" height="32" rx="16" fill="#dcfce7"/><text x="${w - 102}" y="${131 + i * 64}" font-size="14" text-anchor="middle" fill="#166534">Abierto</text>`).join('')}</svg>`)}`;

const samplePrototype = `data:text/html;charset=utf-8,${encodeURIComponent('<body style="margin:0;font:18px sans-serif;background:#f4f2ec;color:#18181b;display:grid;place-items:center;height:100vh">Prototipo de ejemplo</body>')}`;

export const sampleCards = [
  {
    id: 'images-1', topic: 'images', round: 1, kind: 'review', status: 'open', title: 'Lista de cursos: computadora y teléfono', author: 'Claude', from: 'Hilo «Lista de cursos»',
    created_at: new Date(Date.now() - 6e5).toISOString(),
    why: 'Abre cada imagen y marca lo que cambiarías.',
    tags: ['Operator'],
    images: [
      { id: 'wide', src: screen(1280, 800, 9), alt: 'Lista de cursos en computadora', width: 1280, height: 800, created_at: '2026-01-01T00:00:00Z', item_id: 'lista' },
      { id: 'phone', src: screen(390, 780, 9), alt: 'Lista de cursos en teléfono', width: 390, height: 780, created_at: '2026-01-02T00:00:00Z', item_id: 'lista' },
    ],
    items: [{ id: 'lista', label: 'Lista de cursos', body: 'Cada curso es una fila con su estado a la derecha.', options: [opt('Así está bien'), opt('Ajustar')], final: true }],
    answers: [{ id: 'a1', at: new Date(Date.now() - 3e5).toISOString(), choices: {}, notes: {}, marks: [{ image_id: 'wide', n: 1, kind: 'box', x: 0.86, y: 0.12, w: 0.11, h: 0.1, note: 'El estado va más cerca del nombre.' }] }],
  },
  ...[6, 7, 8, 9].map((r) => game(r, { status: 'replaced', answers: [{ at: new Date(Date.now() - (11 - r) * 36e5 + 9e5).toISOString(), choices: { pregunta: 'Ajustar' }, notes: { pregunta: 'El objeto más grande y centrado.' } }] })),
  game(10, { status: 'open', replaces: 'game-9' }),
  {
    id: 'screens-6', topic: 'screens', round: 6, kind: 'plan_draft', status: 'open', title: 'Pantallas del curso · ronda 6', author: 'Claude', from: 'Hilo «Ciclo del operador»',
    created_at: new Date(Date.now() - 2 * 36e5).toISOString(),
    why: 'Cinco de seis filas ya están aprobadas. Falta la lista de cursos en vivo.',
    tags: ['Operator', 'Console'],
    items: [
      { id: 'prep', label: 'Preparación como lista de revisión', options: [opt('Así está bien'), opt('Ajustar')] },
      { id: 'resumen', label: 'Resumen con indicadores', options: [opt('Así está bien'), opt('Ajustar')] },
      { id: 'info', label: 'El tipo de curso define su configuración', options: [opt('Así está bien'), opt('Ajustar')] },
      { id: 'envivo', label: 'Cursos en vivo como lista vertical con «Ver más»', body: 'Hoy son tarjetas en una fila que se desliza de lado. La propuesta es una lista vertical con los tres próximos y un botón «Ver más».', options: [opt('Así está bien'), opt('Ajustar')] },
      { id: 'tienda', label: 'Tienda: curso en vivo ya empezado', options: [opt('Así está bien'), opt('Ajustar')] },
      { id: 'forms', label: 'Formularios con el mismo ancho', options: [opt('Así está bien'), opt('Ajustar')] },
    ],
    answers: [{ at: new Date(Date.now() - 1 * 36e5).toISOString(), choices: { prep: 'Así está bien', resumen: 'Así está bien', info: 'Así está bien', tienda: 'Así está bien', forms: 'Así está bien' }, notes: {} }],
  },
  {
    id: 'key-1', topic: 'key', round: 1, kind: 'kit_change', status: 'open', title: 'Tu paso: llave de la mesa en producción', author: 'Claude', from: 'Hilo «Mesa en producción»',
    created_at: new Date(Date.now() - 20 * 36e5).toISOString(),
    why: 'La API de producción necesita la llave de la mesa para publicar tarjetas. Solo tú puedes ponerla.',
    tags: ['API'],
    items: [{ id: 'paso', label: '¿Ya pusiste la llave?', body: 'En el panel del servidor, agrega la variable con la llave que te pasé en la tarjeta anterior.', options: [opt('Listo'), opt('Después')], final: true }],
    answers: [],
  },
  {
    id: 'pair-1', topic: 'pair', round: 1, kind: 'plan_draft', status: 'open', title: 'Correo de bienvenida: asunto y hora de envío', author: 'Codex', from: 'Hilo «Correos»',
    created_at: new Date(Date.now() - 19 * 36e5).toISOString(),
    why: 'El correo de bienvenida sale al inscribirse. Faltan dos decisiones para publicarlo.',
    blocking: true,
    tags: ['API'],
    items: [
      { id: 'asunto', label: 'Asunto del correo', body: 'Hoy dice «Bienvenido». La propuesta nombra el curso.', options: [opt('Con el nombre del curso'), opt('Dejarlo igual')] },
      { id: 'hora', label: 'Hora de envío', options: [opt('Al inscribirse'), opt('A las 9 del día siguiente')] },
    ],
    answers: [],
  },
  {
    id: 'one-1', topic: 'one-1', round: 1, kind: 'plan', status: 'open', title: 'Borrador de issue: ordenar los avisos', author: 'Claude', from: 'Hilo «Avisos»',
    created_at: new Date(Date.now() - 21 * 36e5).toISOString(),
    why: 'El issue ordena los avisos por fecha y junta los iguales. Si te parece bien, lo abro tal cual.',
    why_html: '<p>Los avisos se ordenan por fecha y los iguales se juntan.</p><table><thead><tr><th>Qué cambia</th><th>Botón</th><th>Qué hace</th></tr></thead><tbody><tr><td>Avisos repetidos</td><td><strong>Juntar</strong></td><td>Deja uno solo con el número de veces</td></tr><tr><td>Avisos viejos</td><td><strong>Archivar</strong></td><td>Los pasa a Historial después de 7 días</td></tr></tbody></table>',
    items: [{ id: 'one', label: 'Borrador de issue: ordenar los avisos', options: [opt('Ábrelo así'), opt('Tengo notas')], final: false }],
    answers: [],
  },
  {
    id: 'judge-1', topic: 'judge-1', round: 1, kind: 'judge_label', status: 'open', title: '¿Acertó el juez en la respuesta sobre un reembolso?', author: 'Grok', from: 'Revisión de respuestas',
    created_at: new Date(Date.now() - 26 * 36e5).toISOString(),
    why: 'Califica lo que respondió el modelo, para que las siguientes corridas aprendan de tu veredicto.',
    items: [{ id: 'veredicto', label: 'Tu veredicto', body: '**Alumno:** «Pagué dos veces el mismo curso.»\n\n**Modelo:** «Te devolvemos el segundo pago en 5 días hábiles.»', options: [opt('Bien'), opt('Le faltó algo'), opt('Mal')], final: true }],
    answers: [],
  },
  // Three alike sign-in notices: each is one press from its row in Avisos, and the bar above answers all three.
  ...[1, 2, 3].map((n) => ({
    id: `entry-${n}`, topic: `entry-${n}`, round: 1, kind: 'trace_note', status: 'open', title: 'Aviso: alguien entró', author: 'Registro de entradas', from: null,
    created_at: new Date(Date.now() - n * 9e5).toISOString(),
    why: `Se entró con tu cuenta hoy a las ${8 + n}:05 (hora local). Si no fuiste tú, cambia tus llaves.`,
    items: [{ id: '_', label: 'Aviso: alguien entró', options: [opt('Fui yo'), opt('No fui yo')] }],
    tags: ['Llaves'],
    answers: [],
  })),
  // Two cards put off to another day: they wait folded in the footer of Pendientes.
  ...['Revisar el texto de bienvenida', 'Elegir la portada del curso'].map((title, i) => ({
    id: `later-${i + 1}`, topic: `later-${i + 1}`, round: 1, kind: 'review', status: 'open', title, author: 'Hilo de diseño', from: null,
    created_at: new Date(Date.now() - (i + 2) * 36e5).toISOString(),
    postponed: { until: new Date(Date.now() + (i + 1) * 864e5).toISOString().slice(0, 10), at: new Date().toISOString() },
    why: 'La pusiste para otro día.',
    items: [{ id: '_', label: title, options: [opt('Así está bien'), opt('Cámbialo')] }],
    answers: [],
  })),
  // Notices that ask nothing: they wait under Avisos, where several are marked seen at once.
  ...['Se guardó una llave nueva', 'Se renovó una llave', 'Terminó la copia de seguridad'].map((title, i) => ({
    id: `notice-${i + 1}`, topic: `notice-${i + 1}`, round: 1, kind: 'trace_note', status: 'open', title, author: 'Registro de entradas', from: null,
    created_at: new Date(Date.now() - (i + 1) * 6e5).toISOString(),
    why: 'Solo para que lo sepas: no hace falta hacer nada.',
    items: [{ id: '_', label: title, options: [] }],
    tags: ['Llaves'],
    answers: [],
  })),
];

// The round a "new version" test brings in: the same questions, one changed, one new.
export function nextRound(card) {
  const items = card.items.map((it) => (it.id === 'tablero' ? { ...it, label: 'Tablero en camino, más corto', body: 'El camino ahora tiene 12 casillas en vez de 20.' } : it));
  items.splice(items.length - 1, 0, { id: 'sonido', label: 'Sonido al acertar', body: 'Un tono corto al acertar y otro al fallar. Se apaga desde el menú.', options: [opt('Así está bien'), opt('Sin sonido')] });
  return { ...card, id: `game-${card.round + 1}`, round: card.round + 1, title: `Juego de preguntas · ronda ${card.round + 1}`, replaces: card.id, created_at: new Date().toISOString(), items, answers: [] };
}
