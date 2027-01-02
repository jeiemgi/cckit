// Sample data for the Agentes section. Titles, numbers and costs are generic examples. The live desk
// still draws tasks, agents, the queue, deliveries and the since-last-visit numbers from here, each
// under a «Datos de muestra» notice, until their read routes exist (#923). Ahora's card lists,
// Ambientes and Etapas read the desk; the prototype build (`vite build --mode proto`) reads `now` and
// `envs` from here as well.
//
// A task's `state` is an A2A task state: submitted, working, input-required, completed, failed,
// canceled. `step` is how far it got on the delivery path (STEPS), counted from 0.

export const STEPS = ['Tomado', 'PR abierto', 'CI', 'Revisión', 'En develop', 'En producción'];

export const STATE = {
  submitted: { label: 'En cola', badge: 'badge-ghost' },
  working: { label: 'Trabajando', badge: 'badge-info' },
  'input-required': { label: 'Te necesita', badge: 'badge-warning' },
  completed: { label: 'Terminado', badge: 'badge-success' },
  failed: { label: 'Falló', badge: 'badge-error' },
  canceled: { label: 'Cancelado', badge: 'badge-neutral' },
  idle: { label: 'Libre', badge: 'badge-ghost' },
};

const ago = (min) => new Date(Date.now() - min * 60000).toISOString();

export const tasks = [
  {
    id: 101, title: 'Un solo correo después de una compra', agent: 'Claude', model: 'Opus', state: 'working', step: 3,
    pr: 202, ci: 'verde', since: ago(120), tokens: 410000, minutes: 46, cost: 1.4,
    doing: 'Espera la revisión automática del PR.',
    timeline: [
      { at: ago(170), what: 'Tomó el issue' },
      { at: ago(150), what: 'Abrió el PR 202' },
      { at: ago(130), what: 'CI en verde' },
      { at: ago(120), what: 'Pidió revisión' },
    ],
    trace: { calls: 212, errors: 0, minutes: 46, tokens: 410000, url: '#traza-101',
      tree: [
        { name: 'invoke_agent Claude', ms: 2760000, children: [
          { name: 'execute_tool Read', say: 'Leyó archivos del repositorio', ms: 1200, n: 38 },
          { name: 'execute_tool Edit', say: 'Editó archivos', ms: 900, n: 21 },
          { name: 'execute_tool Bash', say: 'Corrió las pruebas', ms: 412000, n: 6 },
          { name: 'execute_tool Bash', say: 'Subió sus cambios', ms: 9000, n: 3 },
        ] },
      ] },
  },
  {
    id: 102, title: 'Arreglar las pruebas unitarias del API', agent: 'Claude', model: 'Opus', state: 'failed', step: 2,
    pr: 205, ci: 'rojo', since: ago(35), tokens: 1100000, minutes: 130, cost: 2.1,
    doing: 'CI en rojo: 3 de 1,240 pruebas. Reintento 2 de 3.',
    timeline: [
      { at: ago(165), what: 'Tomó el issue' },
      { at: ago(110), what: 'Abrió el PR 205' },
      { at: ago(80), what: 'CI en rojo: 5 pruebas' },
      { at: ago(35), what: 'CI en rojo: 3 pruebas', bad: true },
    ],
    trace: { calls: 488, errors: 3, minutes: 130, tokens: 1100000, url: '#traza-102',
      tree: [
        { name: 'invoke_agent Claude', ms: 7800000, children: [
          { name: 'execute_tool Bash', say: 'Corrió las pruebas: siguen 3 en rojo', ms: 1900000, n: 14, bad: true },
          { name: 'execute_tool Edit', say: 'Editó archivos', ms: 2400, n: 57 },
        ] },
      ] },
  },
  {
    id: 103, title: 'Revisar que los agentes consulten el sistema de diseño', agent: 'Codex', model: 'GPT', state: 'input-required', step: 0,
    since: ago(12), tokens: 90000, minutes: 12, cost: 0.6,
    doing: 'Pide una decisión: ¿bloquear o solo avisar?',
    question: '¿El chequeo bloquea el PR o solo avisa?',
    timeline: [
      { at: ago(24), what: 'Tomó el issue' },
      { at: ago(12), what: 'Te hizo una pregunta' },
    ],
    trace: { calls: 31, errors: 0, minutes: 12, tokens: 90000, url: '#traza-103', tree: [] },
  },
];

export const agents = [
  { name: 'Claude', state: 'working', queue: 44, tokens: 2.4, cost: 3.2 },
  { name: 'Codex', state: 'input-required', queue: 1, tokens: 0.3, cost: 0.6 },
  { name: 'Grok', state: 'idle', queue: 0, tokens: 0, cost: 0 },
];

export const since = { hours: 3, develop: 2, production: 1, failed: 1, traces: 18, cost: 4.1 };

export const queue = {
  next: [
    { agent: 'Claude', id: 110, title: 'Pestaña de chat para el agente de la mesa', count: 44 },
    { agent: 'Codex', id: 111, title: 'Cada constructor guarda su archivo de trazas', count: 1 },
    { agent: 'Grok', id: null, title: '', count: 0 },
  ],
  ready: [
    { id: 120, title: 'Columnas ordenables en las tablas', priority: 'p1' },
    { id: 102, title: 'Arreglar las pruebas unitarias del API', priority: 'p2', agent: 'Claude' },
    { id: 121, title: 'Invitar a un segmento a un curso nuevo', priority: null },
    { id: 122, title: 'Prospectos por campaña cada día', priority: null },
    { id: 123, title: 'Cola de trabajo como una sola fuente', priority: null },
    { id: 124, title: 'Foto de perfil para estudiantes', priority: null },
  ],
  unsorted: 173,
};

export const delivered = {
  byAgent: [
    { agent: 'Claude', count: 14, firstTime: 0.79, hours: 2.1, cost: 21.4 },
    { agent: 'Grok', count: 4, firstTime: 0.5, hours: 3.4, cost: 2.2 },
    { agent: 'Codex', count: 1, firstTime: 1, hours: 1.2, cost: 0.9 },
  ],
  latest: [
    { pr: 202, title: 'Un solo correo después de una compra', agent: 'Claude', where: 'develop', at: ago(60), plus: 212, minus: 40 },
    { pr: 198, title: 'Columnas ordenables', agent: 'Grok', where: 'producción', at: ago(1500), plus: 88, minus: 12 },
  ],
};

// What each environment runs now, newest first. `ahead` = merged here, not yet in the next one.
export const envs = [
  { id: 'develop', branch: 'develop', label: 'Desarrollo', sha: 'a263533', at: ago(25), waiting: [202, 201], page: 1, has_more: true, prs: [
    { pr: 202, title: 'Un solo correo después de una compra', author: 'Claude' },
    { pr: 201, title: 'Etiquetas de etapa únicas', author: 'Claude' },
    { pr: 199, title: 'Filtro por repositorio', author: 'Grok' },
    { pr: 197, title: 'Recordatorio de clase en vivo', author: 'Claude' },
    { pr: 196, title: 'Exportar alumnos a CSV', author: 'Codex' },
    { pr: 195, title: 'Corregir el total del carrito', author: 'Claude' },
    { pr: 194, title: 'Portada generada para cursos', author: 'Grok' },
    { pr: 193, title: 'Fecha de vencimiento en constancias', author: 'Claude' },
  ] },
  { id: 'staging', branch: 'staging', label: 'Pruebas', sha: '9f1c2e0', at: ago(180), waiting: [199], page: 1, has_more: true, prs: [
    { pr: 199, title: 'Filtro por repositorio', author: 'Grok' },
    { pr: 197, title: 'Recordatorio de clase en vivo', author: 'Claude' },
    { pr: 196, title: 'Exportar alumnos a CSV', author: 'Codex' },
    { pr: 195, title: 'Corregir el total del carrito', author: 'Claude' },
    { pr: 194, title: 'Portada generada para cursos', author: 'Grok' },
    { pr: 193, title: 'Fecha de vencimiento en constancias', author: 'Claude' },
  ] },
  { id: 'production', branch: 'main', label: 'Producción', sha: '4d07b1a', at: ago(1500), page: 1, has_more: true, prs: [
    { pr: 198, title: 'Columnas ordenables', author: 'Grok' },
    { pr: 197, title: 'Recordatorio de clase en vivo', author: 'Claude' },
    { pr: 196, title: 'Exportar alumnos a CSV', author: 'Codex' },
    { pr: 195, title: 'Corregir el total del carrito', author: 'Claude' },
    { pr: 194, title: 'Portada generada para cursos', author: 'Grok' },
    { pr: 193, title: 'Fecha de vencimiento en constancias', author: 'Claude' },
  ] },
];

// «Ver más» in the prototype: five older sample PRs, no address (sample PRs have none).
export function moreSample(e) {
  const low = Math.min(...e.prs.map((p) => p.pr));
  return Array.from({ length: 5 }, (_, i) => ({ pr: low - 1 - i, title: `Cambio anterior ${i + 1}`, author: 'Claude' }));
}

// Ahora's card lists in the prototype, in the shape of GET /app/api/agents/now.
export const now = {
  langfuse: false,
  waiting: [{ card_id: 'sample-1', title: 'Elige el texto del botón de compra', kind: 'judge_label', agent: 'Claude', from: 'Hilo de checkout', created_at: ago(40), trace: null }],
  unread: [{ card_id: 'sample-2', title: 'Revisa el plan de migración', kind: 'plan_draft', agent: 'Codex', from: 'Hilo de datos', created_at: ago(300), answered_at: ago(200), answer_id: 'a1', trace: null }],
  untraced: [{ card_id: 'sample-3', title: 'Confirma la portada del curso', kind: 'judge_label', agent: 'Grok', from: null, created_at: ago(90), trace: null, missing: ['trace_id', 'requested_from'] }],
};
