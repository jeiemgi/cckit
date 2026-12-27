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
  answers: [],
  ...extra,
});

export const sampleCards = [
  ...[6, 7, 8, 9].map((r) => game(r, { status: 'replaced', answers: [{ at: new Date(Date.now() - (11 - r) * 36e5 + 9e5).toISOString(), choices: { pregunta: 'Ajustar' }, notes: { pregunta: 'El objeto más grande y centrado.' } }] })),
  game(10, { status: 'open', replaces: 'game-9' }),
  {
    id: 'screens-6', topic: 'screens', round: 6, kind: 'plan_draft', status: 'open', title: 'Pantallas del curso · ronda 6', author: 'Claude', from: 'Hilo «Ciclo del operador»',
    created_at: new Date(Date.now() - 2 * 36e5).toISOString(),
    why: 'Cinco de seis filas ya están aprobadas. Falta la lista de cursos en vivo.',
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
    items: [{ id: 'paso', label: '¿Ya pusiste la llave?', body: 'En el panel del servidor, agrega la variable con la llave que te pasé en la tarjeta anterior.', options: [opt('Listo'), opt('Después')], final: true }],
    answers: [],
  },
  {
    id: 'judge-1', topic: 'judge-1', round: 1, kind: 'judge_label', status: 'open', title: '¿Acertó el juez en la respuesta sobre un reembolso?', author: 'Grok', from: 'Revisión de respuestas',
    created_at: new Date(Date.now() - 26 * 36e5).toISOString(),
    why: 'Califica lo que respondió el modelo, para que las siguientes corridas aprendan de tu veredicto.',
    items: [{ id: 'veredicto', label: 'Tu veredicto', body: '**Alumno:** «Pagué dos veces el mismo curso.»\n\n**Modelo:** «Te devolvemos el segundo pago en 5 días hábiles.»', options: [opt('Bien'), opt('Le faltó algo'), opt('Mal')], final: true }],
    answers: [],
  },
];

// The round a "new version" test brings in: the same questions, one changed, one new.
export function nextRound(card) {
  const items = card.items.map((it) => (it.id === 'tablero' ? { ...it, label: 'Tablero en camino, más corto', body: 'El camino ahora tiene 12 casillas en vez de 20.' } : it));
  items.splice(items.length - 1, 0, { id: 'sonido', label: 'Sonido al acertar', body: 'Un tono corto al acertar y otro al fallar. Se apaga desde el menú.', options: [opt('Así está bien'), opt('Sin sonido')] });
  return { ...card, id: `game-${card.round + 1}`, round: card.round + 1, title: `Juego de preguntas · ronda ${card.round + 1}`, replaces: card.id, created_at: new Date().toISOString(), items, answers: [] };
}
