import { getRoutineStore, putRoutineStore } from "../api";

// --- Datos por cuenta ---
// Estas claves guardan datos de una cuenta, a veces aún sin subir. Se guardan aparte por
// usuario: «Salir» no las borra (si la cuenta vuelve, siguen ahí) y la cuenta siguiente no
// las ve. Sin cuenta activa se usa la clave tal cual. Si un módulo renombra su clave, hay
// que cambiarla aquí o deja de separarse por cuenta.
const ACCOUNT_KEYS = new Set([
  "coach_ai_routines_v1", // rutinas (este archivo)
  "coach_ai_routines_dirty_v1", // rutinas sin subir (este archivo)
  "coach_ai_active_session_v1", // state/activeSession.tsx
  "coach_ai_session_outbox_v1", // lib/sessionOutbox.ts
  "coach_ai_meal_outbox_v1", // lib/nutrition/mealOutbox.ts
  "coach_ai_active_subject_id_v1", // state/athlete.tsx
  "coach_ai_athlete_list_v1", // lib/athleteList.ts
]);
// Copia del catálogo de ejercicios. Se separó por cuenta después que las de arriba.
const CATALOG_KEYS = [
  "coach_ai_exercise_catalog_v2",
  "coach_ai_exercise_catalog_v1", // formato antiguo
];
// Marcas de que las claves de antes (sin cuenta) ya pasaron a su dueño. Se hace una sola vez:
// si no, cada entrada se quedaría con lo que se escribiera sin sesión.
const KEY_ACCOUNT_MIGRATED = "coach_ai_storage_by_account_v1";
const KEY_CATALOG_MIGRATED = "coach_ai_catalog_by_account_v1";

let storageOwner: string | null = null;

function storageKey(key: string): string {
  return storageOwner && (ACCOUNT_KEYS.has(key) || CATALOG_KEYS.includes(key)) ? `${key}@${storageOwner}` : key;
}

/** Cuenta dueña de los datos guardados ahora (null sin sesión). */
export function storageAccount(): string | null {
  return storageOwner;
}

/**
 * Cambia la cuenta dueña de los datos guardados. Lo llama `state/auth.tsx` al arrancar, entrar
 * y salir, antes de que el resto de la app lea nada. La primera vez que hay cuenta, las claves
 * de antes (sin cuenta) pasan a ella: eran de quien tenía la sesión abierta.
 */
export function setStorageAccount(userId: string | null): void {
  const next = userId?.trim() || null;
  if (next === storageOwner) return;
  storageOwner = next;
  stopRoutineSync();
  if (next) {
    migrateLegacyAccountKeys();
    migrateLegacyCatalog(next);
  }
}

function migrateLegacyAccountKeys(): void {
  try {
    if (localStorage.getItem(KEY_ACCOUNT_MIGRATED) === "1") return;
    let complete = true;
    for (const key of ACCOUNT_KEYS) {
      if (!moveKey(key, storageKey(key))) complete = false;
    }
    // Si algo no se pudo mover, se reintenta en la próxima entrada en vez de dejarlo perdido.
    if (complete) localStorage.setItem(KEY_ACCOUNT_MIGRATED, "1");
  } catch (err) {
    console.error("No se pudieron pasar los datos guardados a la cuenta", err);
  }
}

/**
 * El catálogo de antes puede ser de otra cuenta del mismo equipo: si tiene ejercicios propios,
 * pasa a quien los creó; si no, a la cuenta que entra.
 */
function migrateLegacyCatalog(current: string): void {
  try {
    if (localStorage.getItem(KEY_CATALOG_MIGRATED) === "1") return;
    const owner = catalogOwner(localStorage.getItem(CATALOG_KEYS[0])) ?? current;
    let complete = true;
    for (const key of CATALOG_KEYS) {
      if (!moveKey(key, `${key}@${owner}`)) complete = false;
    }
    if (complete) localStorage.setItem(KEY_CATALOG_MIGRATED, "1");
  } catch (err) {
    console.error("No se pudo pasar el catálogo guardado a la cuenta", err);
  }
}

function catalogOwner(raw: string | null): string | null {
  try {
    const items: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(items)) return null;
    const owned = items.find((item: Partial<ExerciseCatalogItem> | null) => item?.owner_user_id);
    return (owned as ExerciseCatalogItem | undefined)?.owner_user_id ?? null;
  } catch {
    return null;
  }
}

/**
 * Mueve un valor a otra clave. Se borra antes de escribir porque con el almacenamiento lleno
 * una copia no cabría; si la escritura falla, el valor vuelve a su clave original.
 */
function moveKey(from: string, to: string): boolean {
  const value = localStorage.getItem(from);
  if (value === null) return true;
  if (localStorage.getItem(to) !== null) return false;
  localStorage.removeItem(from);
  try {
    localStorage.setItem(to, value);
    return true;
  } catch (err) {
    localStorage.setItem(from, value);
    console.error(`No se pudo pasar "${from}" a la cuenta`, err);
    return false;
  }
}

export function loadJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(storageKey(key));
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function saveJSON(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(storageKey(key), JSON.stringify(value));
    return true;
  } catch (err) {
    // QuotaExceededError u otro fallo de persistencia: no tumbar la app.
    console.error(`No se pudo guardar "${key}" en localStorage`, err);
    return false;
  }
}

export function loadString(key: string): string | null {
  try {
    return localStorage.getItem(storageKey(key));
  } catch {
    return null;
  }
}

export function saveString(key: string, value: string): boolean {
  try {
    localStorage.setItem(storageKey(key), value);
    return true;
  } catch (err) {
    console.error(`No se pudo guardar "${key}" en localStorage`, err);
    return false;
  }
}

export function removeKey(key: string): void {
  try {
    localStorage.removeItem(storageKey(key));
  } catch {
    // Almacenamiento no disponible: nada que borrar.
  }
}

export type ExerciseCatalogItem = {
  id: string;
  group: string;
  family: string;
  variation?: string;
  subvariation?: string;
  aliases?: string[];
  extra_muscles?: Array<{ group: string; weight: number }>;
  scope?: "global" | "custom";
  owner_user_id?: string | null;
  created_at_utc: string;
};

type LegacyExerciseCatalogItem = {
  id: string;
  group?: string;
  family?: string;
  variation?: string;
  subvariation?: string;
  name?: string;
  aliases?: string[];
  path?: string[];
  scope?: "global" | "custom";
  owner_user_id?: string | null;
  created_at_utc?: string;
};

export type RoutineTemplate = {
  id: string;
  name: string;
  exercises: RoutineExerciseTemplate[];
  created_at_utc: string;
  shared_routine_id?: string;
  updated_at_utc?: string;
};

export type RoutineExerciseTemplate = {
  name: string;
  group?: string;
  target_sets_min: number;
  target_sets_max: number;
  target_reps_min: number;
  target_reps_max: number;
  rest_seconds: number;
};

const KEY_EXERCISES_V1 = "coach_ai_exercise_catalog_v1";
const KEY_EXERCISES_V2 = "coach_ai_exercise_catalog_v2";
const KEY_ROUTINES = "coach_ai_routines_v1";
const ROUTINES_SCHEMA = "coach_ai_routines_v2";
const DEFAULT_ROUTINES_SCOPE = "__global__";
const DEFAULT_TARGET_SETS = 3;
const DEFAULT_TARGET_REPS_MIN = 8;
const DEFAULT_TARGET_REPS_MAX = 12;
const DEFAULT_REST_SECONDS = 90;

type RoutinesStoreV2 = {
  schema: typeof ROUTINES_SCHEMA;
  scopes: Record<string, RoutineTemplate[]>;
};

export type RoutinePropagationTarget = {
  athlete_id: string;
  routine_id: string;
  routine_name: string;
};

export type RoutinePropagationResult = {
  updated_count: number;
  athlete_ids: string[];
};

function clean(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim();
}

function normalizeKey(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function splitName(name: string): string[] {
  if (name.includes(">")) {
    return name
      .split(">")
      .map((part) => clean(part))
      .filter(Boolean);
  }

  return name
    .split(" - ")
    .map((part) => clean(part))
    .filter(Boolean);
}

function buildPathKey(group: string, family: string, variation: string, subvariation: string): string {
  return [group, family, variation, subvariation].map((value) => normalizeKey(value)).join("|");
}

function parseBoundedInt(value: unknown, fallback: number, min: number, max: number): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.max(min, Math.min(max, Math.round(numeric)));
}

function parseOptionalBoundedInt(value: unknown, min: number, max: number): number | null {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return Math.max(min, Math.min(max, Math.round(numeric)));
}

function parseLegacyRepsRange(value: unknown): { min: number; max: number } | null {
  const text = clean(value);
  if (!text) return null;
  const matches = text.match(/\d+/g);
  if (!matches || matches.length === 0) return null;

  const values = matches
    .map((token) => Number(token))
    .filter((numeric) => Number.isFinite(numeric))
    .map((numeric) => Math.max(1, Math.min(100, Math.round(numeric))));

  if (values.length === 0) return null;
  if (values.length === 1) {
    return { min: values[0], max: values[0] };
  }

  const first = values[0];
  const second = values[1];
  return {
    min: Math.min(first, second),
    max: Math.max(first, second),
  };
}

/** Acepta "3" o "3-4" (rango). Usado para el campo Series, editable como texto libre. */
export function parseSetsRangeText(value: string): { min: number; max: number } | null {
  const text = clean(value);
  if (!text) return null;
  const matches = text.match(/\d+/g);
  if (!matches || matches.length === 0) return null;

  const values = matches
    .slice(0, 2)
    .map((token) => Number(token))
    .filter((numeric) => Number.isFinite(numeric))
    .map((numeric) => Math.max(1, Math.min(30, Math.round(numeric))));

  if (values.length === 0) return null;
  return {
    min: Math.min(...values),
    max: Math.max(...values),
  };
}

export function formatSetsRange(min: number, max: number): string {
  return min === max ? String(min) : `${min}-${max}`;
}

function inferGroupFromRoutineExerciseName(name: string): string | null {
  if (!name.includes(">")) return null;
  const parts = name
    .split(">")
    .map((part) => clean(part))
    .filter(Boolean);
  if (parts.length < 2) return null;
  return clean(parts[0]) || null;
}

function normalizeRoutineExercise(raw: unknown): RoutineExerciseTemplate | null {
  if (typeof raw === "string") {
    const name = clean(raw);
    if (!name) return null;
    const inferredGroup = inferGroupFromRoutineExerciseName(name);
    return {
      name,
      group: inferredGroup || undefined,
      target_sets_min: DEFAULT_TARGET_SETS,
      target_sets_max: DEFAULT_TARGET_SETS,
      target_reps_min: DEFAULT_TARGET_REPS_MIN,
      target_reps_max: DEFAULT_TARGET_REPS_MAX,
      rest_seconds: DEFAULT_REST_SECONDS,
    };
  }

  if (!raw || typeof raw !== "object") return null;
  const source = raw as {
    name?: unknown;
    target_sets?: unknown;
    sets?: unknown;
    target_sets_min?: unknown;
    sets_min?: unknown;
    target_sets_max?: unknown;
    sets_max?: unknown;
    target_reps_min?: unknown;
    reps_min?: unknown;
    target_reps_max?: unknown;
    reps_max?: unknown;
    target_reps?: unknown;
    reps?: unknown;
    rest_seconds?: unknown;
    rest_sec?: unknown;
    group?: unknown;
  };

  const name = clean(source.name);
  if (!name) return null;

  const legacySetsSingle = parseOptionalBoundedInt(source.target_sets ?? source.sets, 1, 30);
  const directSetsMin = parseOptionalBoundedInt(source.target_sets_min ?? source.sets_min, 1, 30);
  const directSetsMax = parseOptionalBoundedInt(source.target_sets_max ?? source.sets_max, 1, 30);
  const setsMin = directSetsMin ?? directSetsMax ?? legacySetsSingle ?? DEFAULT_TARGET_SETS;
  const setsMax = directSetsMax ?? directSetsMin ?? legacySetsSingle ?? DEFAULT_TARGET_SETS;
  const normalizedSetsMin = Math.min(setsMin, setsMax);
  const normalizedSetsMax = Math.max(setsMin, setsMax);
  const directRepsMin = parseOptionalBoundedInt(source.target_reps_min ?? source.reps_min, 1, 100);
  const directRepsMax = parseOptionalBoundedInt(source.target_reps_max ?? source.reps_max, 1, 100);
  const legacyRepsRange = parseLegacyRepsRange(source.target_reps ?? source.reps);
  const repsMin = directRepsMin ?? directRepsMax ?? legacyRepsRange?.min ?? DEFAULT_TARGET_REPS_MIN;
  const repsMax = directRepsMax ?? directRepsMin ?? legacyRepsRange?.max ?? DEFAULT_TARGET_REPS_MAX;
  const restSeconds = parseBoundedInt(source.rest_seconds ?? source.rest_sec, DEFAULT_REST_SECONDS, 0, 900);
  const normalizedRepsMin = Math.min(repsMin, repsMax);
  const normalizedRepsMax = Math.max(repsMin, repsMax);
  const explicitGroup = clean(source.group);
  const inferredGroup = inferGroupFromRoutineExerciseName(name);
  const normalizedGroup = explicitGroup || inferredGroup;

  return {
    name,
    group: normalizedGroup || undefined,
    target_sets_min: normalizedSetsMin,
    target_sets_max: normalizedSetsMax,
    target_reps_min: normalizedRepsMin,
    target_reps_max: normalizedRepsMax,
    rest_seconds: restSeconds,
  };
}

function normalizeRoutineExerciseList(raw: unknown): RoutineExerciseTemplate[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: RoutineExerciseTemplate[] = [];
  for (const entry of raw) {
    const next = normalizeRoutineExercise(entry);
    if (!next) continue;
    const key = `${normalizeKey(next.group || "")}|${normalizeKey(next.name)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(next);
  }
  return out;
}

function normalizeRoutineTemplate(raw: unknown): RoutineTemplate | null {
  if (!raw || typeof raw !== "object") return null;
  const source = raw as {
    id?: unknown;
    name?: unknown;
    exercises?: unknown;
    created_at_utc?: unknown;
    shared_routine_id?: unknown;
    updated_at_utc?: unknown;
  };
  const name = clean(source.name);
  if (!name) return null;
  const created = clean(source.created_at_utc) || new Date().toISOString();
  const sharedRoutineId = clean(source.shared_routine_id) || uid("srt");
  const updatedAt = clean(source.updated_at_utc);
  return {
    id: clean(source.id) || uid("rt"),
    name,
    exercises: normalizeRoutineExerciseList(source.exercises),
    created_at_utc: created,
    shared_routine_id: sharedRoutineId,
    updated_at_utc: updatedAt || undefined,
  };
}

function toCanonicalItem(source: LegacyExerciseCatalogItem): ExerciseCatalogItem | null {
  const path = (source.path || []).map((part) => clean(part)).filter(Boolean);
  const groupFromField = clean(source.group);
  const familyFromField = clean(source.family);
  const variationFromField = clean(source.variation);
  const subvariationFromField = clean(source.subvariation);
  const name = clean(source.name);
  const nameParts = splitName(name);

  let group = groupFromField;
  let family = "";
  let variation = "";
  let subvariation = "";

  if (familyFromField) {
    group = groupFromField || "General";
    family = familyFromField;
    variation = variationFromField;
    subvariation = subvariationFromField;
  } else if (path.length >= 2) {
    group = group || path[0];
    family = path[1];
    if (path.length >= 3) variation = path[2];
    if (path.length >= 4) subvariation = path.slice(3).join(" > ");

    if (path.length === 2 && nameParts.length > 1) {
      const pathFamily = normalizeKey(family);
      const nameFamily = normalizeKey(nameParts[0] || "");
      const nameComposed = normalizeKey(nameParts.join(" - "));
      const rawName = normalizeKey(name);

      if (pathFamily === nameFamily || pathFamily === nameComposed || pathFamily === rawName) {
        family = nameParts[0] || family;
        variation = nameParts[1] || variation;
        subvariation = nameParts.slice(2).join(" > ") || subvariation;
      }
    }
  } else if (path.length === 1) {
    group = group || "General";
    if (nameParts.length > 1) {
      family = nameParts[0] || path[0];
      variation = nameParts[1] || "";
      subvariation = nameParts.slice(2).join(" > ");
    } else {
      family = path[0];
    }
  } else if (nameParts.length > 0) {
    group = group || "General";
    family = nameParts[0] || "";
    variation = nameParts[1] || "";
    subvariation = nameParts.slice(2).join(" > ");
  }

  group = clean(group) || "General";
  family = clean(family);
  variation = clean(variation);
  subvariation = clean(subvariation);

  if (!family) return null;

  const aliases = (source.aliases || []).map((alias) => clean(alias)).filter(Boolean);
  const dedupAliases = Array.from(new Set(aliases));

  return {
    id: clean(source.id) || uid("ex"),
    group,
    family,
    variation: variation || undefined,
    subvariation: subvariation || undefined,
    aliases: dedupAliases.length > 0 ? dedupAliases : undefined,
    scope: source.scope === "global" ? "global" : "custom",
    owner_user_id: source.owner_user_id || null,
    created_at_utc: source.created_at_utc || new Date().toISOString(),
  };
}

function migrateCatalog(items: LegacyExerciseCatalogItem[]): ExerciseCatalogItem[] {
  const map = new Map<string, ExerciseCatalogItem>();

  for (const raw of items) {
    const next = toCanonicalItem(raw);
    if (!next) continue;

    const key = `${next.scope || "custom"}|${next.owner_user_id || ""}|${buildPathKey(next.group, next.family, next.variation || "", next.subvariation || "")}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, next);
      continue;
    }

    const aliases = Array.from(
      new Set([...(existing.aliases || []), ...(next.aliases || [])].map((alias) => clean(alias)).filter(Boolean)),
    );

    map.set(key, {
      ...existing,
      aliases: aliases.length > 0 ? aliases.sort((a, b) => a.localeCompare(b)) : undefined,
    });
  }

  return Array.from(map.values()).sort((a, b) => {
    const ak = [a.scope || "custom", a.group, a.family, a.variation || "", a.subvariation || ""].join(" > ");
    const bk = [b.scope || "custom", b.group, b.family, b.variation || "", b.subvariation || ""].join(" > ");
    return ak.localeCompare(bk);
  });
}

export function loadExerciseCatalog(): ExerciseCatalogItem[] {
  const v2 = loadJSON<ExerciseCatalogItem[]>(KEY_EXERCISES_V2, []);
  if (v2.length > 0) {
    return migrateCatalog(v2 as LegacyExerciseCatalogItem[]);
  }

  const legacy = loadJSON<LegacyExerciseCatalogItem[]>(KEY_EXERCISES_V1, []);
  if (legacy.length === 0) return [];

  const migrated = migrateCatalog(legacy);
  if (migrated.length > 0) {
    saveJSON(KEY_EXERCISES_V2, migrated);
  }
  return migrated;
}

export function saveExerciseCatalog(items: ExerciseCatalogItem[]): void {
  const normalized = migrateCatalog(items as LegacyExerciseCatalogItem[]);
  saveJSON(KEY_EXERCISES_V2, normalized);
}

function normalizeRoutineScopeKey(athleteId?: string | null): string {
  const normalized = clean(athleteId);
  return normalized || DEFAULT_ROUTINES_SCOPE;
}

function normalizeRoutineList(raw: unknown): RoutineTemplate[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: RoutineTemplate[] = [];
  for (const entry of raw) {
    const next = normalizeRoutineTemplate(entry);
    if (!next) continue;
    if (seen.has(next.id)) continue;
    seen.add(next.id);
    out.push(next);
  }
  return out;
}

function normalizeRoutinesStore(rawValue: unknown): RoutinesStoreV2 {
  const scopes: Record<string, RoutineTemplate[]> = {};

  const assignScope = (scopeRaw: string, itemsRaw: unknown) => {
    const scope = normalizeRoutineScopeKey(scopeRaw);
    scopes[scope] = normalizeRoutineList(itemsRaw);
  };

  if (Array.isArray(rawValue)) {
    assignScope(DEFAULT_ROUTINES_SCOPE, rawValue);
    return { schema: ROUTINES_SCHEMA, scopes };
  }

  if (rawValue && typeof rawValue === "object") {
    const source = rawValue as { schema?: unknown; scopes?: unknown };
    const sourceScopes =
      source.schema === ROUTINES_SCHEMA && source.scopes && typeof source.scopes === "object" && !Array.isArray(source.scopes)
        ? source.scopes
        : rawValue;

    if (sourceScopes && typeof sourceScopes === "object" && !Array.isArray(sourceScopes)) {
      for (const [scope, maybeList] of Object.entries(sourceScopes as Record<string, unknown>)) {
        if (scope === "schema") continue;
        if (scope === "scopes" && maybeList && typeof maybeList === "object" && !Array.isArray(maybeList)) {
          for (const [innerScope, innerList] of Object.entries(maybeList as Record<string, unknown>)) {
            assignScope(innerScope, innerList);
          }
          continue;
        }
        assignScope(scope, maybeList);
      }
    }
  }

  return { schema: ROUTINES_SCHEMA, scopes };
}

function cloneRoutineList(items: RoutineTemplate[]): RoutineTemplate[] {
  return items.map((entry) => ({
    ...entry,
    exercises: entry.exercises.map((exercise) => ({ ...exercise })),
  }));
}

function cloneRoutineForScope(template: RoutineTemplate): RoutineTemplate {
  return {
    ...template,
    id: uid("rt"),
    created_at_utc: new Date().toISOString(),
    updated_at_utc: undefined,
    exercises: template.exercises.map((exercise) => ({ ...exercise })),
  };
}

function readRoutinesStore(): RoutinesStoreV2 {
  const rawValue = loadJSON<unknown>(KEY_ROUTINES, []);
  const normalized = normalizeRoutinesStore(rawValue);

  try {
    if (JSON.stringify(rawValue) !== JSON.stringify(normalized)) {
      saveJSON(KEY_ROUTINES, normalized);
    }
  } catch {
    saveJSON(KEY_ROUTINES, normalized);
  }

  return normalized;
}

function writeRoutinesStore(store: RoutinesStoreV2): void {
  saveJSON(KEY_ROUTINES, normalizeRoutinesStore(store));
  markRoutinesDirty();
  scheduleRoutinesPush();
}

// --- Sync de rutinas con backend (write-through, last-write-wins) ---

export const ROUTINES_HYDRATED_EVENT = "coach-ai:routines-hydrated";

// Marca "hay cambios locales sin pushear". Sobrevive reloads: si el push
// falla (offline), la próxima hidratación sube lo local en vez de pisarlo.
const KEY_ROUTINES_DIRTY = "coach_ai_routines_dirty_v1";

let routineSyncEnabled = false;
let routinePushTimer: ReturnType<typeof setTimeout> | null = null;

/** Al cambiar de cuenta: un envío pendiente subiría con la sesión de la cuenta siguiente. */
function stopRoutineSync(): void {
  if (routinePushTimer !== null) clearTimeout(routinePushTimer);
  routinePushTimer = null;
  routineSyncEnabled = false;
}

function markRoutinesDirty(): void {
  try {
    localStorage.setItem(storageKey(KEY_ROUTINES_DIRTY), "1");
  } catch {
    // sin persistencia del flag: el peor caso vuelve a last-write-wins
  }
}

function clearRoutinesDirty(): void {
  try {
    localStorage.removeItem(storageKey(KEY_ROUTINES_DIRTY));
  } catch {
    // ignorar
  }
}

function routinesAreDirty(): boolean {
  try {
    return localStorage.getItem(storageKey(KEY_ROUTINES_DIRTY)) === "1";
  } catch {
    return false;
  }
}

function currentScopesForBackend(): Record<string, unknown[]> {
  const raw = loadJSON<unknown>(KEY_ROUTINES, []);
  const normalized = normalizeRoutinesStore(raw);
  return normalized.scopes as unknown as Record<string, unknown[]>;
}

async function pushRoutinesNow(): Promise<void> {
  const owner = storageOwner;
  await putRoutineStore(currentScopesForBackend());
  // Si cambió la cuenta mientras subía, la marca de pendiente ya es de otra cuenta.
  if (storageOwner === owner) clearRoutinesDirty();
}

function scheduleRoutinesPush(): void {
  if (!routineSyncEnabled) return;
  if (routinePushTimer !== null) clearTimeout(routinePushTimer);
  routinePushTimer = setTimeout(() => {
    routinePushTimer = null;
    pushRoutinesNow().catch((err) => {
      console.warn("No se pudo sincronizar rutinas con el backend", err);
    });
  }, 1200);
}

function storeHasRoutines(scopes: Record<string, unknown>): boolean {
  return Object.values(scopes).some((list) => Array.isArray(list) && list.length > 0);
}

/**
 * Trae el store remoto y reconcilia con localStorage.
 * Prioridad: cambios locales sin pushear (dirty) > remoto no vacío > local no vacío.
 * El push write-through queda habilitado solo tras hidratar con éxito, para no
 * pisar datos remotos nuevos con una copia local vieja tras un fallo de red.
 */
export async function hydrateRoutinesFromBackend(): Promise<void> {
  // Si la cuenta cambia mientras se espera al servidor, lo que llega es de la cuenta anterior:
  // no se guarda ni se activa el envío automático.
  const owner = storageOwner;
  try {
    const localScopes = currentScopesForBackend();

    if (routinesAreDirty() && storeHasRoutines(localScopes)) {
      await pushRoutinesNow();
      if (storageOwner === owner) routineSyncEnabled = true;
      return;
    }

    const remote = await getRoutineStore();
    if (storageOwner !== owner) return;
    const remoteScopes =
      remote && typeof remote.scopes === "object" && remote.scopes !== null ? remote.scopes : {};

    if (storeHasRoutines(remoteScopes)) {
      const normalized = normalizeRoutinesStore({ schema: ROUTINES_SCHEMA, scopes: remoteScopes });
      saveJSON(KEY_ROUTINES, normalized);
      clearRoutinesDirty();
      window.dispatchEvent(new CustomEvent(ROUTINES_HYDRATED_EVENT));
    } else if (storeHasRoutines(localScopes)) {
      await pushRoutinesNow();
    }
    if (storageOwner === owner) routineSyncEnabled = true;
  } catch (err) {
    console.warn("No se pudo hidratar rutinas desde el backend; modo local", err);
  }
}

function routineMatchesByIdentity(source: RoutineTemplate, candidate: RoutineTemplate): boolean {
  if (source.shared_routine_id && candidate.shared_routine_id && source.shared_routine_id === candidate.shared_routine_id) {
    return true;
  }
  return normalizeKey(source.name) === normalizeKey(candidate.name);
}

function resolveCandidateScopes(store: RoutinesStoreV2, athleteIds?: string[]): string[] {
  if (Array.isArray(athleteIds) && athleteIds.length > 0) {
    return Array.from(new Set(athleteIds.map((value) => normalizeRoutineScopeKey(value)))).filter(Boolean);
  }
  return Object.keys(store.scopes).filter((scope) => scope !== DEFAULT_ROUTINES_SCOPE);
}

export function loadRoutines(athleteId?: string | null): RoutineTemplate[] {
  const store = readRoutinesStore();
  const scope = normalizeRoutineScopeKey(athleteId);
  const hasScope = Object.prototype.hasOwnProperty.call(store.scopes, scope);

  if (!hasScope && scope !== DEFAULT_ROUTINES_SCOPE) {
    const defaults = store.scopes[DEFAULT_ROUTINES_SCOPE] || [];
    if (defaults.length > 0) {
      store.scopes[scope] = defaults.map((entry) => cloneRoutineForScope(entry));
      writeRoutinesStore(store);
    }
  }

  return cloneRoutineList(store.scopes[scope] || []);
}

export function saveRoutines(items: RoutineTemplate[], athleteId?: string | null): void {
  const scope = normalizeRoutineScopeKey(athleteId);
  const store = readRoutinesStore();
  store.scopes[scope] = normalizeRoutineList(items);
  writeRoutinesStore(store);
}

export function listRoutinePropagationTargets(params: {
  source_athlete_id?: string | null;
  source_routine_id: string;
  athlete_ids?: string[];
}): RoutinePropagationTarget[] {
  const store = readRoutinesStore();
  const sourceScope = normalizeRoutineScopeKey(params.source_athlete_id);
  const sourceList = store.scopes[sourceScope] || [];
  const sourceRoutine = sourceList.find((entry) => entry.id === params.source_routine_id);
  if (!sourceRoutine) return [];

  const targets: RoutinePropagationTarget[] = [];
  const candidateScopes = resolveCandidateScopes(store, params.athlete_ids);

  for (const scope of candidateScopes) {
    if (scope === sourceScope) continue;
    const routines = store.scopes[scope] || [];
    for (const routine of routines) {
      if (!routineMatchesByIdentity(sourceRoutine, routine)) continue;
      targets.push({
        athlete_id: scope,
        routine_id: routine.id,
        routine_name: routine.name,
      });
      break;
    }
  }

  return targets.sort((a, b) => a.athlete_id.localeCompare(b.athlete_id));
}

export function propagateRoutineUpdate(params: {
  source_athlete_id?: string | null;
  source_routine_id: string;
  next_name: string;
  next_exercises: RoutineExerciseTemplate[];
  athlete_ids?: string[];
}): RoutinePropagationResult {
  const store = readRoutinesStore();
  const sourceScope = normalizeRoutineScopeKey(params.source_athlete_id);
  const sourceList = store.scopes[sourceScope] || [];
  const sourceRoutine = sourceList.find((entry) => entry.id === params.source_routine_id);
  if (!sourceRoutine) return { updated_count: 0, athlete_ids: [] };

  const normalizedExercises = normalizeRoutineExerciseList(params.next_exercises);
  const nextName = clean(params.next_name) || sourceRoutine.name;
  const updatedAt = new Date().toISOString();
  const candidateScopes = resolveCandidateScopes(store, params.athlete_ids);
  const touchedAthletes = new Set<string>();
  let updatedCount = 0;

  for (const scope of candidateScopes) {
    if (scope === sourceScope) continue;
    const routines = store.scopes[scope] || [];
    let scopeChanged = false;
    store.scopes[scope] = routines.map((routine) => {
      if (!routineMatchesByIdentity(sourceRoutine, routine)) return routine;
      scopeChanged = true;
      updatedCount += 1;
      return {
        ...routine,
        name: nextName,
        exercises: normalizedExercises.map((exercise) => ({ ...exercise })),
        shared_routine_id: sourceRoutine.shared_routine_id || routine.shared_routine_id || uid("srt"),
        updated_at_utc: updatedAt,
      };
    });

    if (scopeChanged) {
      touchedAthletes.add(scope);
    }
  }

  if (updatedCount > 0) {
    writeRoutinesStore(store);
  }

  return {
    updated_count: updatedCount,
    athlete_ids: Array.from(touchedAthletes).sort((a, b) => a.localeCompare(b)),
  };
}

export function uid(prefix = "id"): string {
  return `${prefix}_${Math.random().toString(16).slice(2)}_${Date.now().toString(16)}`;
}
