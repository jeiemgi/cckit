// The role table. Every permission rule of the desk lives here and nowhere else.

export const KINDS = ['plan_draft', 'judge_label', 'trace_note', 'kit_change'];
export const ROLES = ['superadmin', 'admin', 'trainer', 'builder', 'support'];

const TABLE = {
  // No access to any /api route except health.
  support: { read: false, create: [], answer: [], lap: false, keep: false, models: false },
  builder: { read: true, create: ['plan_draft'], answer: [], lap: false, keep: false, models: false },
  trainer: { read: true, create: [], answer: ['judge_label', 'trace_note'], lap: false, keep: false, models: false },
  admin: {
    read: true,
    create: KINDS,
    answer: ['plan_draft', 'judge_label', 'trace_note'],
    lap: true,
    keep: true,
    models: true,
  },
  superadmin: { read: true, create: KINDS, answer: KINDS, lap: true, keep: true, models: true },
};

export const isRole = (role) => Object.hasOwn(TABLE, role);
export const canRead = (role) => isRole(role) && TABLE[role].read;
export const canCreate = (role, kind) => isRole(role) && TABLE[role].create.includes(kind);
export const canAnswer = (role, kind) => isRole(role) && TABLE[role].answer.includes(kind);
// A person closes a card when they may answer its kind.
export const canClose = canAnswer;
export const canStartLap = (role) => isRole(role) && TABLE[role].lap;
// Marking a card as a judge example keeps its images past the 90-day expiry.
export const canKeepExample = (role) => isRole(role) && TABLE[role].keep;
// Setting the models scale (settings.js) changes which model every agent run uses.
export const canSetModels = (role) => isRole(role) && TABLE[role].models;
