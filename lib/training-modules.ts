// TRAINING MODULES + THE STARTER COURSE (Jon, 2026-11-25): "build the training modules and the admin
// page for that. Also add the brand guide for walk-ins, how to enter a unit, and the Slack and
// Breezeway videos."
//
// A MODULE is an ordered group of library items (videos, docs, FAQs) for one or more role tracks.
// Onboarding a person assigns every lesson in every module on their track, in module order; their
// page shows the course module by module. With no modules saved, the older rule still applies
// (a track's audience + every required item), so nothing breaks before the course exists.
//
// Kept in app_settings (`training_modules`) — a dozen rows edited by one or two managers, no table.
//
// THE STARTER COURSE is written from Jon's own rules (topics/housekeeping, the PTE and red-button
// lines, the Slack tag conventions, "housekeepers never create tasks"). Nothing in it is invented:
// where a rule was not given (the door-lock steps), the module is created empty for Jon to fill.
// Seeding is idempotent — an item is matched by its English title, a module by its slug, and an
// existing quiz is never overwritten.
import 'server-only'
import { getSettingFresh, getSetting, setSetting } from './app-settings'
import { supabaseAdmin } from './supabase-admin'
import { listItems, createItem, type TrainingItem } from './training'

import { expandTracks, orderRoleModules, rolesForModule, type Role } from './team-roles'
import { ROLE_SEED } from './training-role-seed'
// A module's tracks are role keys (lib/team-roles.ts). Old track keys saved before 12-14 are read as their roles.
export type Track = Role
export type Module = {
  id: string
  title: { en: string; es: string | null }
  summary: { en: string | null; es: string | null }
  tracks: Track[]
  itemIds: string[]
  sortOrder: number
  status: 'active' | 'draft'
  updatedAt: string | null
  updatedBy: string | null
}
const KEY = 'training_modules'
const str = (v: any) => (v == null ? '' : String(v))
const clean = (v: any, max: number) => str(v).replace(/\s+/g, ' ').trim().slice(0, max)
const slug = (s: string) => str(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60)

function norm(m: any): Module | null {
  const en = clean(m?.title?.en ?? m?.titleEn, 120)
  if (!en) return null
  return {
    id: clean(m?.id, 80) || slug(en),
    title: { en, es: clean(m?.title?.es ?? m?.titleEs, 120) || null },
    summary: { en: clean(m?.summary?.en ?? m?.summaryEn, 300) || null, es: clean(m?.summary?.es ?? m?.summaryEs, 300) || null },
    tracks: expandTracks(m?.tracks),
    itemIds: Array.from(new Set((Array.isArray(m?.itemIds) ? m.itemIds : []).map(str).filter(Boolean))),
    sortOrder: Number.isFinite(Number(m?.sortOrder)) ? Number(m.sortOrder) : 100,
    status: m?.status === 'draft' ? 'draft' : 'active',
    updatedAt: m?.updatedAt ?? null, updatedBy: m?.updatedBy ?? null,
  }
}
const sortMods = (a: Module, b: Module) => a.sortOrder - b.sortOrder || a.title.en.localeCompare(b.title.en)

export async function listModules(fresh = false): Promise<Module[]> {
  const raw = await (fresh ? getSettingFresh : getSetting)<{ modules?: any[] }>(KEY, { modules: [] })
  return (Array.isArray(raw?.modules) ? raw.modules : []).map(norm).filter(Boolean).sort(sortMods as any) as Module[]
}
async function writeModules(mods: Module[], by: string) {
  return setSetting(KEY, { modules: mods.slice().sort(sortMods) }, by)
}

export async function saveModule(inp: any, by: string): Promise<{ ok: true; module: Module } | { ok: false; error: string }> {
  const m = norm(inp)
  if (!m) return { ok: false, error: 'Give the module a title (English).' }
  const mods = await listModules(true)
  const i = mods.findIndex(x => x.id === m.id)
  if (i < 0 && !inp?.id) { let id = m.id, n = 2; while (mods.some(x => x.id === id)) id = `${m.id}-${n++}`; m.id = id }
  if (i < 0 && inp?.sortOrder == null) m.sortOrder = (mods.length ? mods[mods.length - 1].sortOrder : 0) + 10
  m.updatedAt = new Date().toISOString(); m.updatedBy = by
  const next = i >= 0 ? mods.map((x, j) => (j === i ? m : x)) : mods.concat([m])
  const r = await writeModules(next, by)
  return r.ok ? { ok: true, module: m } : { ok: false, error: r.error || 'could not save' }
}
export async function deleteModule(id: string, by: string): Promise<{ ok: boolean; error?: string }> {
  const mods = await listModules(true)
  return writeModules(mods.filter(m => m.id !== id), by)
}
/** Move a module up or down one place. */
export async function moveModule(id: string, dir: -1 | 1, by: string): Promise<{ ok: boolean; error?: string }> {
  const mods = await listModules(true)
  const i = mods.findIndex(m => m.id === id), j = i + dir
  if (i < 0 || j < 0 || j >= mods.length) return { ok: true }
  const a = mods[i].sortOrder, b = mods[j].sortOrder
  mods[i].sortOrder = b; mods[j].sortOrder = a === b ? b + dir : a
  return writeModules(mods, by)
}

/** The lessons of a role's course, in course order (COURSE_ORDER, then other modules on the role by sort order),
 *  or null when no module covers the role (old rule applies). */
export function moduleItemIds(mods: Module[], track: Track | null): string[] | null {
  if (!track) return null
  const mine = orderRoleModules(mods.filter(m => m.status === 'active').sort(sortMods), track)
  if (!mine.length) return null
  const out: string[] = []
  for (const m of mine) for (const id of m.itemIds) if (out.indexOf(id) < 0) out.push(id)
  return out
}
/** A role's modules in course order (the portal's Training tab). */
export function roleModules(mods: Module[], track: Track | null): Module[] {
  return track ? orderRoleModules(mods.filter(m => m.status === 'active').sort(sortMods), track) : []
}

// ---------------------------------------------------------------- the starter course
type Lesson = {
  kind: 'video' | 'doc'
  titleEn: string; titleEs: string; summaryEn: string; summaryEs: string; bodyEn?: string; bodyEs?: string
  tags: string[]; audience: string[]
  quiz?: { q: { en: string; es: string }; options: { en: string[]; es: string[] }; answer: number }[]
}
export type StarterModule = { id: string; titleEn: string; titleEs: string; summaryEn: string; summaryEs: string; tracks: Track[]; lessons: Lesson[] }

// Starter modules take their roles from the course order (lib/team-roles.ts COURSE_ORDER).
const FIELD: Track[] = []
const ALL: Track[] = []

export const STARTER: StarterModule[] = [
  {
    id: 'welcome', tracks: ALL,
    titleEn: 'Welcome to Stay', titleEs: 'Bienvenido a Stay',
    summaryEn: 'Who we are, the guest we work for, and the standard we hold.', summaryEs: 'Quiénes somos, el huésped para quien trabajamos y el estándar que mantenemos.',
    lessons: [{
      kind: 'doc', tags: ['housekeeping', 'safety'], audience: [],
      titleEn: 'The Stay standard', titleEs: 'El estándar de Stay',
      summaryEn: 'Why we do what we do — read this first.', summaryEs: 'Por qué hacemos lo que hacemos — lee esto primero.',
      bodyEn: `Stay Hospitality runs vacation rentals across Miami-Dade and Broward. Every unit is someone's home for a few nights, and every guest is trusting us with it.

THE FIRST MINUTE
A guest walks in at 4 pm. In that first minute they decide how their stay — and their review — will go. Everything we do is about that minute: a unit that feels like nobody was ever there, and that everything works.

WHY THE RULES EXIST
Our rules are not paperwork. Each one protects a guest, a teammate or you:
• We knock and wait, because a guest's privacy comes first.
• We take photos, because photos prove the unit was ready and protect you.
• We report problems right away, because the next guest should never find them.
• We tell the team early when we're running late, so customer care can tell the guest before they arrive.

HOW WE TALK
The team talks in Slack. Tag your manager, and tag @ccs (our customer care team) when you need information. Writing in Spanish is fine — end your message with @Eve translate (or react 🌐 to any message) and she translates it. Tag @Eve on its own to ask her something.

RED-BUTTON ISSUES
Some mistakes cannot be undone. We call them red-button issues. The first one you will learn is walking in on a guest. A red-button issue can lead to disciplinary action or termination. When you are not sure — stop and ask.`,
      bodyEs: `Stay Hospitality administra alquileres vacacionales en Miami-Dade y Broward. Cada unidad es el hogar de alguien por unas noches, y cada huésped nos la confía.

EL PRIMER MINUTO
Un huésped entra a las 4 pm. En ese primer minuto decide cómo será su estadía — y su reseña. Todo lo que hacemos es para ese minuto: una unidad que se siente como si nadie hubiera estado allí, y donde todo funciona.

POR QUÉ EXISTEN LAS REGLAS
Nuestras reglas no son trámites. Cada una protege a un huésped, a un compañero o a ti:
• Tocamos y esperamos, porque la privacidad del huésped es primero.
• Tomamos fotos, porque las fotos prueban que la unidad estaba lista y te protegen.
• Reportamos los problemas enseguida, porque el próximo huésped nunca debe encontrarlos.
• Avisamos temprano si vamos tarde, para que atención al cliente le avise al huésped antes de que llegue.

CÓMO NOS COMUNICAMOS
El equipo habla por Slack. Etiqueta a tu gerente, y etiqueta a @ccs (nuestro equipo de atención al cliente) cuando necesites información. Puedes escribir en español — termina tu mensaje con @Eve traduce (o reacciona 🌐 a cualquier mensaje) y ella lo traduce. Etiqueta a @Eve sola para hacerle una pregunta.

PROBLEMAS DE BOTÓN ROJO
Algunos errores no se pueden deshacer. Los llamamos problemas de botón rojo. El primero que aprenderás es entrar cuando hay un huésped adentro. Un problema de botón rojo puede llevar a una acción disciplinaria o al despido. Si no estás seguro — detente y pregunta.`,
      quiz: [
        { q: { en: 'What time do guests arrive?', es: '¿A qué hora llegan los huéspedes?' }, options: { en: ['11 am', '4 pm', '6 pm'], es: ['11 am', '4 pm', '6 pm'] }, answer: 1 },
        { q: { en: 'Who do you tag in Slack when you need information?', es: '¿A quién etiquetas en Slack cuando necesitas información?' }, options: { en: ['Your manager and @ccs', 'The guest', 'Nobody — call the office'], es: ['A tu gerente y a @ccs', 'Al huésped', 'A nadie — llama a la oficina'] }, answer: 0 },
        { q: { en: 'What is a red-button issue?', es: '¿Qué es un problema de botón rojo?' }, options: { en: ['A small mistake you fix later', 'A mistake that cannot be undone and can lead to termination', 'A broken appliance'], es: ['Un error pequeño que arreglas después', 'Un error que no se puede deshacer y puede llevar al despido', 'Un electrodoméstico roto'] }, answer: 1 },
      ],
    }],
  },
  {
    id: 'apps', tracks: ALL,
    titleEn: 'Get on your apps', titleEs: 'Configura tus apps',
    summaryEn: 'Homebase, Breezeway, Slack and Lighthouse — set up all four.', summaryEs: 'Homebase, Breezeway, Slack y Lighthouse — configura las cuatro.',
    lessons: [{
      kind: 'doc', tags: ['breezeway', 'lighthouse'], audience: [],
      titleEn: 'Your four apps', titleEs: 'Tus cuatro apps',
      summaryEn: 'What each app is for, and how to get in.', summaryEs: 'Para qué sirve cada app y cómo entrar.',
      bodyEn: `You will get an invite email from each app. Open each one and tap the link to create your login. Can't find one? Check spam, then tell your manager.

HOMEBASE — your schedule and your hours
Clock in when you start and clock out when you finish, every day. Your hours in Homebase are what you are paid for.

BREEZEWAY — your work
Every clean, inspection and job lives here, with the unit and the time. Download it from the App Store or Google Play and log in with your invite.

SLACK — how the team talks
Download it and join from your invite. Then finish your profile: a photo, your role, your email and your phone number, so everyone knows who they're talking to.

LIGHTHOUSE — your page
This page. Your training, your schedule for the week, your hours, your tasks and your inspections. Save it to your home screen.

When each app is set up, tick it on the Training tab.`,
      bodyEs: `Recibirás un correo de invitación de cada app. Abre cada uno y toca el enlace para crear tu usuario. ¿No encuentras uno? Revisa el correo no deseado y luego avísale a tu gerente.

HOMEBASE — tu horario y tus horas
Marca entrada cuando empiezas y salida cuando terminas, todos los días. Tus horas en Homebase son las que se te pagan.

BREEZEWAY — tu trabajo
Cada limpieza, inspección y trabajo está aquí, con la unidad y la hora. Descárgala del App Store o Google Play y entra con tu invitación.

SLACK — cómo se comunica el equipo
Descárgala y únete desde tu invitación. Luego completa tu perfil: una foto, tu puesto, tu correo y tu número de teléfono, para que todos sepan con quién hablan.

LIGHTHOUSE — tu página
Esta página. Tu capacitación, tu horario de la semana, tus horas, tus tareas y tus inspecciones. Guárdala en tu pantalla de inicio.

Cuando cada app esté lista, márcala en la pestaña Capacitación.`,
      quiz: [
        { q: { en: 'Where do you clock in and out?', es: '¿Dónde marcas entrada y salida?' }, options: { en: ['Slack', 'Homebase', 'Breezeway'], es: ['Slack', 'Homebase', 'Breezeway'] }, answer: 1 },
        { q: { en: 'Where are your cleans and jobs?', es: '¿Dónde están tus limpiezas y trabajos?' }, options: { en: ['Breezeway', 'Homebase', 'Email'], es: ['Breezeway', 'Homebase', 'Correo'] }, answer: 0 },
        { q: { en: 'What goes on your Slack profile?', es: '¿Qué va en tu perfil de Slack?' }, options: { en: ['Nothing', 'Photo, role, email and phone', 'Only your name'], es: ['Nada', 'Foto, puesto, correo y teléfono', 'Solo tu nombre'] }, answer: 1 },
      ],
    }],
  },
  {
    id: 'slack', tracks: ALL,
    titleEn: 'How we use Slack', titleEs: 'Cómo usamos Slack',
    summaryEn: 'Who to tag, what to post, and when.', summaryEs: 'A quién etiquetar, qué publicar y cuándo.',
    lessons: [{
      kind: 'video', tags: ['housekeeping'], audience: ['housekeeping', 'maintenance', 'supervision', 'ccs', 'office'],
      titleEn: 'How we use Slack', titleEs: 'Cómo usamos Slack',
      summaryEn: 'Eve walks you through Slack: tagging, PTE, damage, running late.', summaryEs: 'Eve te enseña Slack: etiquetas, PTE, daños y cuando vas tarde.',
      bodyEn: `Slack is how the team talks. If it is not in Slack, the team does not know.

1. START AND END YOUR DAY
When you start, say good morning in your team's channel and tag @here. When you finish, say goodbye the same way. That is how we know who is working.

2. ALWAYS TAG
• @name reaches one person. @ccs reaches the customer care team. @here reaches everyone in the channel who is working now.
• @channel reaches everyone, working or not. Only for something urgent.
• No tag means nobody is notified. If you forgot the tag, send the message again with the tag.
• If it is urgent and nobody answers, call.

3. WHEN YOU ARE TAGGED
Reply, or react with a check mark or a thumbs up. On your day off you do not have to answer. When you are back, open "Mentions & reactions" and answer what you missed.

4. WHAT YOU POST
• Before you go to any unit, read Slack. Extensions and changes are posted there.
• Permission to enter (PTE): ask in Slack, tag your supervisor and @ccs, and wait for the written answer.
• Running behind on a clean: tell the team by 3:15 pm so CCS can tell the guest. Arrivals are at 4 pm.
• Damage or something broken: post it in your housekeeping channel with clear photos and a clear description. The office creates the task. You never create tasks in Breezeway.
• Something a guest left behind: post it in the housekeeping channel.
• You do not need to post when a unit is ready, unless it is close to 4 pm.

5. NEED A TRANSLATION
End your message with @Eve translate, or react 🌐 to any message, and she translates it. Tagging @Eve without the word asks her a question.

6. YOUR PROFILE
Add your photo, your role, your email and your phone number.

7. WHEN YOU DISAGREE
Never argue in Slack or by text. Pick up the phone and talk it out. We are on the same team and want the same thing: happy guests and a happy team.`,
      bodyEs: `Slack es como habla el equipo. Si no está en Slack, el equipo no lo sabe.

1. EMPIEZA Y TERMINA TU DÍA
Cuando empieces, saluda en el canal de tu equipo y etiqueta @here. Cuando termines, despídete igual. Así sabemos quién está trabajando.

2. SIEMPRE ETIQUETA
• @nombre llega a una persona. @ccs llega al equipo de atención al cliente. @here llega a todos los del canal que están trabajando ahora.
• @channel llega a todos, trabajando o no. Solo para algo urgente.
• Sin etiqueta, nadie recibe aviso. Si olvidaste la etiqueta, envía el mensaje otra vez con la etiqueta.
• Si es urgente y nadie contesta, llama.

3. CUANDO TE ETIQUETAN
Contesta, o reacciona con una marca de verificación o un pulgar arriba. En tu día libre no tienes que contestar. Cuando regreses, abre "Mentions & reactions" y contesta lo que te faltó.

4. QUÉ PUBLICAS
• Antes de ir a cualquier unidad, lee Slack. Ahí se publican las extensiones y los cambios.
• Permiso para entrar (PTE): pídelo en Slack, etiqueta a tu supervisor y a @ccs, y espera la respuesta por escrito.
• Vas atrasado en una limpieza: avisa al equipo antes de las 3:15 pm para que CCS le avise al huésped. Las llegadas son a las 4 pm.
• Daños o algo roto: publícalo en tu canal de limpieza con fotos claras y una descripción clara. La oficina crea la tarea. Tú nunca creas tareas en Breezeway.
• Algo que dejó un huésped: publícalo en el canal de limpieza.
• No necesitas avisar cuando una unidad está lista, a menos que sea cerca de las 4 pm.

5. NECESITAS UNA TRADUCCIÓN
Termina tu mensaje con @Eve traduce, o reacciona 🌐 a cualquier mensaje, y ella lo traduce. Etiquetar a @Eve sin la palabra es hacerle una pregunta.

6. TU PERFIL
Agrega tu foto, tu puesto, tu correo y tu número de teléfono.

7. CUANDO NO ESTÁS DE ACUERDO
Nunca discutas en Slack ni por mensaje. Toma el teléfono y habla. Somos el mismo equipo y queremos lo mismo: huéspedes felices y un equipo feliz.`,
      quiz: [
        { q: { en: 'Who does @ccs reach?', es: '¿A quién llega @ccs?' }, options: { en: ['One person', 'Our whole customer care team', 'Everyone in the company'], es: ['A una persona', 'A todo nuestro equipo de atención al cliente', 'A toda la empresa'] }, answer: 1 },
        { q: { en: 'You are running behind on a clean. By what time do you post in Slack?', es: 'Vas atrasado en una limpieza. ¿Antes de qué hora publicas en Slack?' }, options: { en: ['3:15 pm', '4:00 pm', '6:00 pm'], es: ['3:15 pm', '4:00 pm', '6:00 pm'] }, answer: 0 },
        { q: { en: 'Where do housekeepers post damage they find?', es: '¿Dónde publican los daños las personas de limpieza?' }, options: { en: ['In their own housekeeping channel', 'In the damage reports channel', 'In a direct message to the guest'], es: ['En su propio canal de limpieza', 'En el canal de reportes de daños', 'En un mensaje directo al huésped'] }, answer: 0 },
        { q: { en: 'How do you get a Spanish message translated?', es: '¿Cómo traduces un mensaje en español?' }, options: { en: ['End it with @Eve translate, or react 🌐', 'Tag @Eve anywhere in the message', 'Ask a coworker'], es: ['Termínalo con @Eve traduce, o reacciona 🌐', 'Etiqueta a @Eve en cualquier parte del mensaje', 'Pregúntale a un compañero'] }, answer: 0 },
      ],
    }],
  },
  {
    id: 'breezeway', tracks: FIELD,
    titleEn: 'How we use Breezeway', titleEs: 'Cómo usamos Breezeway',
    summaryEn: 'Start a task, photos, the checklist, and finishing it.', summaryEs: 'Iniciar una tarea, fotos, la lista y terminarla.',
    lessons: [{
      kind: 'video', tags: ['breezeway', 'housekeeping'], audience: ['housekeeping', 'maintenance', 'supervision'],
      titleEn: 'How to complete a task in Breezeway', titleEs: 'Cómo completar una tarea en Breezeway',
      summaryEn: 'Eve walks you through a task from start to finish.', summaryEs: 'Eve te guía en una tarea de principio a fin.',
      bodyEn: `Breezeway is where your work lives: every clean, every inspection and every job.

1. EVERY ENTRY IS LOGGED
Any time you go into a unit there must be a Breezeway task for that unit, assigned to you. That is how we know who was in a unit and when.

2. BEFORE YOU GO IN
• Open Breezeway and find the exact unit.
• Open the task assigned to you.
• No task for you on that unit? Do not go in. Ask in Slack and tag your supervisor and @ccs. The office creates the task. Housekeeping never creates tasks.

3. WHEN YOU ARRIVE
Tap Start. The task shows "in progress" and the team can see where you are.

4. WHILE YOU WORK
• Take the photos the checklist asks for.
• The checklist is there so you do not miss anything. It is not the whole job. The job is what you learned in training.
• Something broken, missing or damaged: add a note and a photo, and post it in Slack.

5. WHEN YOU FINISH
Complete the task. If you cannot complete it, leave a comment that says you were in the unit and why.

6. THE RULES
• One task per unit per visit.
• The task must be on the exact unit you are in.
• Tasks are checked every week. A missing or incomplete task is coached first, then escalated.`,
      bodyEs: `Breezeway es donde vive tu trabajo: cada limpieza, cada inspección y cada tarea.

1. CADA ENTRADA QUEDA REGISTRADA
Cada vez que entras a una unidad debe existir una tarea de Breezeway para esa unidad, asignada a ti. Así sabemos quién estuvo en una unidad y cuándo.

2. ANTES DE ENTRAR
• Abre Breezeway y busca la unidad exacta.
• Abre la tarea asignada a ti.
• ¿No hay tarea para ti en esa unidad? No entres. Pregunta en Slack y etiqueta a tu supervisor y a @ccs. La oficina crea la tarea. Limpieza nunca crea tareas.

3. CUANDO LLEGAS
Toca Start. La tarea aparece "en progreso" y el equipo puede ver dónde estás.

4. MIENTRAS TRABAJAS
• Toma las fotos que pide la lista.
• La lista está para que no se te olvide nada. No es todo el trabajo. El trabajo es lo que aprendiste en la capacitación.
• Algo roto, faltante o dañado: agrega una nota y una foto, y publícalo en Slack.

5. CUANDO TERMINAS
Completa la tarea. Si no puedes completarla, deja un comentario que diga que estuviste en la unidad y por qué.

6. LAS REGLAS
• Una tarea por unidad por visita.
• La tarea debe estar en la unidad exacta donde estás.
• Las tareas se revisan cada semana. Una tarea faltante o incompleta primero se corrige con entrenamiento y luego se escala.`,
      quiz: [
        { q: { en: 'You find damage during a clean. Who creates the Breezeway task?', es: 'Encuentras un daño durante una limpieza. ¿Quién crea la tarea en Breezeway?' }, options: { en: ['You do, right away', 'The office — you report it in Slack', 'The guest'], es: ['Tú, enseguida', 'La oficina — tú lo reportas en Slack', 'El huésped'] }, answer: 1 },
        { q: { en: 'What is the checklist in Breezeway for?', es: '¿Para qué es la lista en Breezeway?' }, options: { en: ['It is the whole job, step by step', 'A reminder so you don\'t miss anything', 'Only for supervisors'], es: ['Es todo el trabajo, paso a paso', 'Un recordatorio para que no se te olvide nada', 'Solo para supervisores'] }, answer: 1 },
        { q: { en: 'Something in the unit doesn\'t work. When do you post it?', es: 'Algo en la unidad no funciona. ¿Cuándo lo publicas?' }, options: { en: ['Right away, in Slack', 'At the end of the day', 'Only if the guest complains'], es: ['Enseguida, en Slack', 'Al final del día', 'Solo si el huésped se queja'] }, answer: 0 },
      ],
    }],
  },
  {
    id: 'entering-a-unit', tracks: FIELD,
    titleEn: 'Entering a unit', titleEs: 'Cómo entrar a una unidad',
    summaryEn: 'Permission to enter (PTE), the 11 am rule, and the knock.', summaryEs: 'Permiso para entrar (PTE), la regla de las 11 am y cómo tocar.',
    lessons: [{
      kind: 'doc', tags: ['housekeeping', 'safety'], audience: ['housekeeping', 'maintenance', 'supervision'],
      titleEn: 'How to enter a unit', titleEs: 'Cómo entrar a una unidad',
      summaryEn: 'Every entry, every time — no exceptions.', summaryEs: 'Cada entrada, siempre — sin excepciones.',
      bodyEn: `Every entry, every time. Walking in on a guest is a red-button issue.

1. READ SLACK FIRST
Before you go to any unit, check Slack. Guests extend their stays, and the team posts extensions there. A departure clean can change.

2. KNOW WHICH KIND OF ENTRY IT IS
• Departure clean: all checkouts are confirmed at 11 am. You may go in at 11 am.
• Anything else (maintenance, inspection, a non-departure clean, a delivery): you need permission to enter — PTE — first.
• Never enter a unit before 11 am without written OK from the team or a manager.

3. GET PTE IN SLACK (anything that is not a departure clean)
Post in Slack, tag your supervisor and @ccs, and wait for the written answer. No written answer, no entry.

4. AT THE DOOR — EVERY TIME, EVEN AT 11 AM
• Knock several times.
• Wait 30 seconds.
• Announce yourself: "Housekeeping!" (or "Maintenance!").
• Confirm nobody answers or opens the door.
• Then enter the code slowly.

NOT SURE?
Stop. Don't go in. Ask your manager or @ccs in Slack.`,
      bodyEs: `Cada entrada, siempre. Entrar cuando hay un huésped adentro es un problema de botón rojo.

1. PRIMERO LEE SLACK
Antes de ir a cualquier unidad, revisa Slack. Los huéspedes extienden su estadía, y el equipo publica las extensiones allí. Una limpieza de salida puede cambiar.

2. SABE QUÉ TIPO DE ENTRADA ES
• Limpieza de salida: todas las salidas se confirman a las 11 am. Puedes entrar a las 11 am.
• Cualquier otra cosa (mantenimiento, inspección, una limpieza que no es de salida, una entrega): necesitas permiso para entrar — PTE — primero.
• Nunca entres a una unidad antes de las 11 am sin autorización por escrito del equipo o de un gerente.

3. PIDE EL PTE EN SLACK (todo lo que no sea limpieza de salida)
Publica en Slack, etiqueta a tu supervisor y a @ccs, y espera la respuesta por escrito. Sin respuesta por escrito, no entras.

4. EN LA PUERTA — SIEMPRE, INCLUSO A LAS 11 AM
• Toca varias veces.
• Espera 30 segundos.
• Anúnciate: "¡Housekeeping!" (o "¡Mantenimiento!").
• Confirma que nadie responde ni abre la puerta.
• Luego marca el código despacio.

¿NO ESTÁS SEGURO?
Detente. No entres. Pregúntale a tu gerente o a @ccs en Slack.`,
      quiz: [
        { q: { en: 'When may you enter for a departure clean?', es: '¿Cuándo puedes entrar para una limpieza de salida?' }, options: { en: ['Any time after 9 am', 'At 11 am, once checkouts are confirmed', 'As soon as you arrive'], es: ['Cualquier hora después de las 9 am', 'A las 11 am, cuando se confirman las salidas', 'En cuanto llegues'] }, answer: 1 },
        { q: { en: 'A maintenance job in a unit. What do you need first?', es: 'Un trabajo de mantenimiento en una unidad. ¿Qué necesitas primero?' }, options: { en: ['Nothing — knock and go in', 'PTE: post in Slack, tag your supervisor and @ccs, wait for the written answer', 'A call from the guest'], es: ['Nada — tocas y entras', 'PTE: publica en Slack, etiqueta a tu supervisor y a @ccs, espera la respuesta por escrito', 'Una llamada del huésped'] }, answer: 1 },
        { q: { en: 'At the door, how long do you wait after knocking?', es: 'En la puerta, ¿cuánto esperas después de tocar?' }, options: { en: ['5 seconds', '30 seconds', 'You don\'t wait'], es: ['5 segundos', '30 segundos', 'No esperas'] }, answer: 1 },
        { q: { en: 'What do you do before going to any unit?', es: '¿Qué haces antes de ir a cualquier unidad?' }, options: { en: ['Read Slack for extensions', 'Call the guest', 'Nothing'], es: ['Leer Slack por extensiones', 'Llamar al huésped', 'Nada'] }, answer: 0 },
      ],
    }],
  },
  {
    id: 'red-button', tracks: ALL,
    titleEn: 'Walk-ins: the red-button rule', titleEs: 'Entradas con huésped: la regla de botón rojo',
    summaryEn: 'What a walk-in is, why it is red-button, and how to never have one.', summaryEs: 'Qué es entrar con huésped adentro, por qué es botón rojo y cómo evitarlo siempre.',
    lessons: [{
      kind: 'doc', tags: ['safety', 'housekeeping'], audience: [],
      titleEn: 'Walk-ins are a red-button issue', titleEs: 'Entrar con un huésped adentro es botón rojo',
      summaryEn: 'The one mistake we never make.', summaryEs: 'El único error que nunca cometemos.',
      bodyEn: `WHAT A WALK-IN IS
A walk-in is entering a unit while a guest is inside — or before they have left. For the guest it is a violation of their privacy, and it cannot be undone.

WHY IT IS RED-BUTTON
A walk-in can lead to disciplinary action and/or termination. There is no "small" walk-in.

HOW YOU NEVER HAVE ONE
• Read Slack before you go to any unit — stays get extended.
• Departure cleans: not before 11 am.
• Everything else: PTE in Slack first, written answer, every time.
• At the door: knock several times, wait 30 seconds, announce yourself, confirm nobody answers, enter the code slowly.
• Not sure? Do not go in. Ask your manager or @ccs.`,
      bodyEs: `QUÉ ES
Es entrar a una unidad mientras un huésped está adentro — o antes de que se haya ido. Para el huésped es una violación de su privacidad, y no se puede deshacer.

POR QUÉ ES BOTÓN ROJO
Entrar con un huésped adentro puede llevar a una acción disciplinaria y/o al despido. No existe un caso "pequeño".

CÓMO EVITARLO SIEMPRE
• Lee Slack antes de ir a cualquier unidad — las estadías se extienden.
• Limpiezas de salida: no antes de las 11 am.
• Todo lo demás: PTE en Slack primero, con respuesta por escrito, siempre.
• En la puerta: toca varias veces, espera 30 segundos, anúnciate, confirma que nadie responde, marca el código despacio.
• ¿No estás seguro? No entres. Pregúntale a tu gerente o a @ccs.`,
      quiz: [
        { q: { en: 'What can a walk-in lead to?', es: '¿A qué puede llevar entrar con un huésped adentro?' }, options: { en: ['Nothing, if you apologise', 'Disciplinary action and/or termination', 'A warning only'], es: ['A nada, si pides disculpas', 'Acción disciplinaria y/o despido', 'Solo una advertencia'] }, answer: 1 },
        { q: { en: 'You are not sure if the guest has left. What do you do?', es: 'No estás seguro si el huésped ya salió. ¿Qué haces?' }, options: { en: ['Knock loudly and go in', 'Don\'t go in — ask your manager or @ccs', 'Wait in the unit'], es: ['Tocar fuerte y entrar', 'No entres — pregúntale a tu gerente o a @ccs', 'Esperar dentro de la unidad'] }, answer: 1 },
        { q: { en: 'Which entries need PTE in Slack first?', es: '¿Qué entradas necesitan PTE en Slack primero?' }, options: { en: ['Only departure cleans', 'Everything that is not a departure clean', 'None'], es: ['Solo las limpiezas de salida', 'Todo lo que no sea limpieza de salida', 'Ninguna'] }, answer: 1 },
      ],
    }],
  },
  {
    // FROM THE BRAND STANDARDS (Jon, 2026-12-07: "take our brand guide and build this"). The field parts of
    // "Vacation Rentals Brand Standards, SOPs, Scripts, and Checklists": common areas, claims (the field team's
    // role), lost and found, incident reporting, bed bugs. Where the document and Jon's later rules differ
    // (who creates tasks, where damage is posted, the 30-day lost-and-found rule, the camera sweep), his rules win.
    id: 'standards', tracks: FIELD,
    titleEn: 'The Stay brand standards', titleEs: 'Los estándares de marca de Stay',
    summaryEn: 'Common areas, reporting it right, and the two things you never ignore.', summaryEs: 'Áreas comunes, cómo reportar bien y las dos cosas que nunca se ignoran.',
    lessons: [{
      kind: 'doc', tags: ['housekeeping', 'maintenance'], audience: ['housekeeping', 'maintenance', 'supervision'],
      titleEn: 'Common areas are everyone\'s job', titleEs: 'Las áreas comunes son trabajo de todos',
      summaryEn: 'The pool, the laundry room, pet stations and trash.', summaryEs: 'La piscina, la lavandería, estaciones de mascotas y basura.',
      bodyEn: `The outside is the guest's first impression. Clean walkways, trimmed grass and a clear pool, and the guest is already happy before opening the door. Trash on the ground and a murky pool, and they walk in looking for problems.

It is everyone's job to pick up the piece of trash and to reset the pool furniture, no matter your title. Make it a place you would bring your own family.

1. THE POOL
• Water clear, with no color. If it is not, tell CCS and your manager.
• Furniture set the way it looks in the listing photos.
• Grill clean, with propane in the tank and a grill brush.
• Litter, leaves and branches picked up.
• Towels and belongings collected. Belongings are reported to CCS.
• Pool net there. Pool rules sign visible. Life ring there (commercial pools).
• The gate closes by itself. If it does not, report it.
• Long grass, palm fronds or missing mulch: report it.

2. POOL RULES
No glass or anything breakable at the pool. No pets in the pool area. If you see something unsafe, talk to the guest if you are comfortable, or ask CCS to contact them.

3. THE LAUNDRY ROOM
• Wipe the machines inside and out, and clean the dryer lint trap.
• Sweep and mop, wipe the shelves, take out the trash and put in a new bag.
• Clothes or linens left behind are lost and found: report them and remove them.
• Leaks, pests, a broken machine or graffiti: report it.

4. PET STATIONS AND TRASH
• Empty the pet waste station every visit and refill the bags. Pick up any waste on the ground.
• The trash area is always clean and never overflowing.
• A missing or broken bin is reported to your manager.`,
      bodyEs: `El exterior es la primera impresión del huésped. Pasillos limpios, césped cortado y una piscina clara, y el huésped ya está contento antes de abrir la puerta. Basura en el suelo y una piscina turbia, y entra buscando problemas.

Es trabajo de todos recoger la basura y acomodar los muebles de la piscina, sin importar tu puesto. Que sea un lugar al que traerías a tu propia familia.

1. LA PISCINA
• Agua clara, sin color. Si no, avisa a CCS y a tu gerente.
• Muebles acomodados como se ven en las fotos del anuncio.
• Parrilla limpia, con propano en el tanque y cepillo.
• Basura, hojas y ramas recogidas.
• Toallas y pertenencias recogidas. Las pertenencias se reportan a CCS.
• Red de piscina en su lugar. Letrero de reglas visible. Salvavidas en su lugar (piscinas comerciales).
• La reja se cierra sola. Si no, repórtalo.
• Césped largo, palmas o falta de mantillo: repórtalo.

2. REGLAS DE LA PISCINA
Nada de vidrio ni objetos que se rompan en la piscina. No se permiten mascotas en el área de la piscina. Si ves algo inseguro, habla con el huésped si te sientes cómodo, o pide a CCS que lo contacte.

3. LA LAVANDERÍA
• Limpia las máquinas por dentro y por fuera, y el filtro de pelusa de la secadora.
• Barre y trapea, limpia los estantes, saca la basura y pon una bolsa nueva.
• Ropa o sábanas olvidadas son objetos perdidos: repórtalas y retíralas.
• Fugas, plagas, una máquina dañada o grafiti: repórtalo.

4. ESTACIONES DE MASCOTAS Y BASURA
• Vacía la estación de desechos de mascotas en cada visita y repón las bolsas. Recoge cualquier desecho en el suelo.
• El área de basura siempre está limpia y nunca desbordada.
• Un bote faltante o roto se reporta a tu gerente.`,
      quiz: [
        { q: { en: "You arrive and the pool water is green. What do you do?", es: "Llegas y el agua de la piscina está verde. ¿Qué haces?" }, options: { en: ["Tell CCS and your manager", "Nothing, it is not my job", "Tell the guest it is fine"], es: ["Avisar a CCS y a tu gerente", "Nada, no es mi trabajo", "Decirle al huésped que está bien"] }, answer: 0 },
        { q: { en: "How should the pool furniture be set?", es: "¿Cómo deben quedar los muebles de la piscina?" }, options: { en: ["However the last guest left it", "The way it looks in the listing photos", "Stacked in a corner"], es: ["Como lo dejó el último huésped", "Como se ve en las fotos del anuncio", "Apilados en una esquina"] }, answer: 1 },
        { q: { en: "Whose job is it to pick up trash on the property?", es: "¿De quién es el trabajo de recoger basura en la propiedad?" }, options: { en: ["Only maintenance", "Only housekeeping", "Everyone, no matter your title"], es: ["Solo mantenimiento", "Solo limpieza", "De todos, sin importar tu puesto"] }, answer: 2 },
      ],
    }, {
      kind: 'doc', tags: ['housekeeping', 'maintenance', 'safety'], audience: ['housekeeping', 'maintenance', 'supervision'],
      titleEn: 'Report it right: damage, lost items, incidents', titleEs: 'Repórtalo bien: daños, objetos perdidos, incidentes',
      summaryEn: 'The photos we need, what you never touch, and who you tell.', summaryEs: 'Las fotos que necesitamos, lo que nunca tocas y a quién avisas.',
      bodyEn: `1. DAMAGE
• Take photos before you touch anything: one close for the detail, and one wide that shows the room, so it is clear which unit it is.
• Post it in your housekeeping channel with a clear description. CCS uses your photos for the claim.
• If a guest left because of a problem, or you went to fix something, before and after photos help us.

2. SOMETHING A GUEST LEFT BEHIND
• Take a photo of the item where you found it.
• Label it: what it is, where you found it, and the date. Example: "Men's Nike sneakers size 11, Waves 1, 12/07".
• Post it in the housekeeping channel and say where it is stored. CCS contacts the guest.
• Items nobody claims in 30 days are thrown away. They are not given to the team.

3. NEVER TOUCH
• A weapon: do not pick it up or move it. Tell your manager and CCS right away. Only the police handle it.
• A pet left in a unit that should be empty: tell everyone in Slack so nobody opens the door and lets it out.
• Medication or a medical device: report it to CCS right away.

4. INCIDENTS
An injury, a theft, a break-in, a threat, an unsafe condition, or the police at a property is an incident.
• Make sure everyone is safe. Call 911 if needed.
• Tell your supervisor or manager immediately.
• An incident report is written before the end of your shift.
• Incident reports are confidential. Never share one with a guest or anyone outside the company.`,
      bodyEs: `1. DAÑOS
• Toma fotos antes de tocar nada: una de cerca para el detalle y una amplia que muestre el cuarto, para que quede claro qué unidad es.
• Publícalo en tu canal de limpieza con una descripción clara. CCS usa tus fotos para el reclamo.
• Si un huésped se fue por un problema, o fuiste a arreglar algo, las fotos de antes y después nos ayudan.

2. ALGO QUE DEJÓ UN HUÉSPED
• Toma una foto del objeto donde lo encontraste.
• Etiquétalo: qué es, dónde lo encontraste y la fecha. Ejemplo: "Tenis Nike de hombre talla 11, Waves 1, 12/07".
• Publícalo en el canal de limpieza y di dónde está guardado. CCS contacta al huésped.
• Lo que nadie reclama en 30 días se desecha. No se entrega al equipo.

3. NUNCA TOQUES
• Un arma: no la levantes ni la muevas. Avisa a tu gerente y a CCS de inmediato. Solo la policía la maneja.
• Una mascota en una unidad que debería estar vacía: avisa a todos en Slack para que nadie abra la puerta y la deje salir.
• Medicamentos o un aparato médico: repórtalo a CCS de inmediato.

4. INCIDENTES
Una lesión, un robo, una entrada forzada, una amenaza, una condición insegura o la policía en una propiedad es un incidente.
• Asegúrate de que todos estén a salvo. Llama al 911 si hace falta.
• Avisa a tu supervisor o gerente de inmediato.
• El reporte de incidente se escribe antes de terminar tu turno.
• Los reportes de incidente son confidenciales. Nunca compartas uno con un huésped ni con nadie fuera de la empresa.`,
      quiz: [
        { q: { en: "Which photos do we need of damage?", es: "¿Qué fotos necesitamos de un daño?" }, options: { en: ["One close photo only", "A close photo and a wide photo that shows the room", "No photos, just a message"], es: ["Solo una foto de cerca", "Una foto de cerca y una amplia que muestre el cuarto", "Sin fotos, solo un mensaje"] }, answer: 1 },
        { q: { en: "You find a firearm in a unit. What do you do?", es: "Encuentras un arma de fuego en una unidad. ¿Qué haces?" }, options: { en: ["Move it somewhere safe", "Do not touch it; tell your manager and CCS right away", "Put it in lost and found"], es: ["Moverla a un lugar seguro", "No tocarla; avisar a tu gerente y a CCS de inmediato", "Ponerla en objetos perdidos"] }, answer: 1 },
        { q: { en: "What happens to a lost item nobody claims in 30 days?", es: "¿Qué pasa con un objeto perdido que nadie reclama en 30 días?" }, options: { en: ["It is thrown away", "The person who found it keeps it", "It is given to the team"], es: ["Se desecha", "Se lo queda quien lo encontró", "Se entrega al equipo"] }, answer: 0 },
        { q: { en: "Who can you share an incident report with?", es: "¿Con quién puedes compartir un reporte de incidente?" }, options: { en: ["The guest", "Nobody outside the company", "A friend"], es: ["El huésped", "Nadie fuera de la empresa", "Un amigo"] }, answer: 1 },
      ],
    }, {
      kind: 'doc', tags: ['housekeeping', 'maintenance', 'safety'], audience: ['housekeeping', 'maintenance', 'supervision'],
      titleEn: 'Bed bugs and the camera sweep', titleEs: 'Chinches y la revisión de cámaras',
      summaryEn: 'A red-button issue, and a check you do in every unit.', summaryEs: 'Un problema de botón rojo y una revisión que haces en cada unidad.',
      bodyEn: `1. BED BUGS ARE A RED-BUTTON ISSUE
When a guest reports bed bugs:
• Do not go into the unit, and do not let a vendor in, until pest control or a manager clears it.
• If you think you see bed bugs yourself, tell your manager and CCS right away.
• The office handles the guest. Most reports turn out to be another insect, but every report is treated as real.

2. THE CAMERA SWEEP
Every unit gets a sweep for cameras: on every departure clean, every time a unit is stripped, and on every preventative maintenance visit.
• Look up. Look down. Look in the closets.
• Anything that looks like a camera: take a photo and send it in a direct message to CCS right away. Never post it in a channel.`,
      bodyEs: `1. LAS CHINCHES SON UN PROBLEMA DE BOTÓN ROJO
Cuando un huésped reporta chinches:
• No entres a la unidad, y no dejes entrar a un proveedor, hasta que control de plagas o un gerente lo autorice.
• Si crees ver chinches tú mismo, avisa a tu gerente y a CCS de inmediato.
• La oficina se encarga del huésped. La mayoría de los reportes resultan ser otro insecto, pero cada reporte se trata como real.

2. LA REVISIÓN DE CÁMARAS
Cada unidad se revisa por cámaras: en cada limpieza de salida, cada vez que se desviste una unidad y en cada visita de mantenimiento preventivo.
• Mira arriba. Mira abajo. Mira en los clósets.
• Cualquier cosa que parezca una cámara: toma una foto y envíala por mensaje directo a CCS de inmediato. Nunca la publiques en un canal.`,
      quiz: [
        { q: { en: "A guest reported bed bugs in a unit. When can you go in?", es: "Un huésped reportó chinches en una unidad. ¿Cuándo puedes entrar?" }, options: { en: ["Right away, to check", "Only after pest control or a manager clears it", "After 11 am"], es: ["De inmediato, para revisar", "Solo cuando control de plagas o un gerente lo autorice", "Después de las 11 am"] }, answer: 1 },
        { q: { en: "Where do you look on a camera sweep?", es: "¿Dónde miras en una revisión de cámaras?" }, options: { en: ["Up, down and in the closets", "Only in the bedroom", "Only at the front door"], es: ["Arriba, abajo y en los clósets", "Solo en el cuarto", "Solo en la puerta de entrada"] }, answer: 0 },
      ],
    }],
  },
  {
    id: 'door-locks', tracks: FIELD,
    titleEn: 'Door locks', titleEs: 'Cerraduras',
    summaryEn: 'How to change a door lock code — steps coming from the office.', summaryEs: 'Cómo cambiar el código de una cerradura — los pasos vienen de la oficina.',
    lessons: [],
  },
]

/** The whole course to seed: the 8 starter modules, then the 12-14 role modules (Tess's seed), each on the open roles
 *  whose COURSE_ORDER lists it. A module only a reserved role uses is not seeded (Vic 12-14). */
export const COURSE: StarterModule[] = STARTER.concat(ROLE_SEED).map(m => ({ ...m, tracks: rolesForModule(m.id) })).filter(m => m.tracks.length > 0)

/** The 12-14 role modules are created as DRAFTS: nobody's portal shows them until a manager turns each one on
 *  (after the Spanish is in and Jon has reviewed the course). */
const ROLE_SEED_IDS = new Set(ROLE_SEED.map(m => m.id))

/** Wording fixes to live lessons, applied once by the seed when the old line is still there word for word.
 *  12-14 (Jon's rule, Hazel): a found camera = photo + direct message to CCS, never posted in a channel. */
const LESSON_FIXES: { titleEn: string; en: [string, string]; es: [string, string] }[] = [{
  titleEn: 'Bed bugs and the camera sweep',
  en: ['• Anything that looks like a camera: take a photo and report it in Slack right away. Tag your manager and @ccs.', '• Anything that looks like a camera: take a photo and send it in a direct message to CCS right away. Never post it in a channel.'],
  es: ['• Cualquier cosa que parezca una cámara: toma una foto y repórtalo en Slack de inmediato. Etiqueta a tu gerente y a @ccs.', '• Cualquier cosa que parezca una cámara: toma una foto y envíala por mensaje directo a CCS de inmediato. Nunca la publiques en un canal.'],
}]

/** Create whatever of the starter course is missing. Never overwrites an item, a quiz or a module that exists. */
export async function seedStarter(by: string): Promise<{ ok: true; itemsCreated: number; quizzesCreated: number; modulesCreated: number; textsFilled: number } | { ok: false; error: string }> {
  const db = supabaseAdmin()
  const existing = await listItems(true)
  const byTitle: Record<string, TrainingItem> = {}
  for (const it of existing) byTitle[it.title.en.toLowerCase()] = it
  let itemsCreated = 0, quizzesCreated = 0, modulesCreated = 0, textsFilled = 0
  const mods = await listModules(true)
  let next = mods.slice()
  let order = mods.length ? mods[mods.length - 1].sortOrder : 0
  for (let mi = 0; mi < COURSE.length; mi++) {
    const sm = COURSE[mi]
    const ids: string[] = []
    for (let li = 0; li < sm.lessons.length; li++) {
      const l = sm.lessons[li]
      let it = byTitle[l.titleEn.toLowerCase()]
      if (!it) {
        const r = await createItem({ kind: l.kind, titleEn: l.titleEn, titleEs: l.titleEs, summaryEn: l.summaryEn, summaryEs: l.summaryEs, bodyEn: l.bodyEn, bodyEs: l.bodyEs, tags: l.tags, audience: l.audience, required: false, sortOrder: (mi + 1) * 10 + li }, by)
        if (!r.ok) return { ok: false, error: `${l.titleEn}: ${r.error}` }
        it = r.item; byTitle[l.titleEn.toLowerCase()] = it; itemsCreated++
      }
      // A lesson that exists but has no words yet (the Slack and Breezeway lessons were created as videos to
      // come) takes the starter text. Text someone wrote is never replaced.
      else if (l.bodyEn && !it.body.en && !it.body.es) {
        const { error } = await db.from('training_items').update({ body_en: l.bodyEn, body_es: l.bodyEs || null, updated_at: new Date().toISOString() }).eq('id', it.id)
        if (!error) textsFilled++
      }
      ids.push(it.id)
      if (l.quiz?.length) {
        const { data } = await db.from('training_quizzes').select('item_id').eq('item_id', it.id).maybeSingle()
        if (!data) {
          const { error } = await db.from('training_quizzes').insert({ item_id: it.id, questions: l.quiz, updated_by: by })
          if (!error) quizzesCreated++
        }
      }
    }
    if (!next.some(m => m.id === sm.id)) {
      order += 10
      next = next.concat([{ id: sm.id, title: { en: sm.titleEn, es: sm.titleEs }, summary: { en: sm.summaryEn, es: sm.summaryEs }, tracks: sm.tracks, itemIds: ids, sortOrder: order, status: ROLE_SEED_IDS.has(sm.id) ? 'draft' : 'active', updatedAt: new Date().toISOString(), updatedBy: by }])
      modulesCreated++
    }
  }
  // Existing modules: add any role whose course now lists them (old modules were on the 4 old tracks).
  let rolesAdded = 0
  next = next.map(m => {
    const want = rolesForModule(m.id)
    const add = want.filter(r => m.tracks.indexOf(r) < 0)
    if (!add.length) return m
    rolesAdded++
    return { ...m, tracks: m.tracks.concat(add), updatedAt: new Date().toISOString(), updatedBy: by }
  })
  for (const f of LESSON_FIXES) {
    const it = byTitle[f.titleEn.toLowerCase()]
    if (!it) continue
    const en = it.body.en || '', es = it.body.es || ''
    const patch: Record<string, any> = {}
    if (en.indexOf(f.en[0]) >= 0) patch.body_en = en.replace(f.en[0], f.en[1])
    if (es.indexOf(f.es[0]) >= 0) patch.body_es = es.replace(f.es[0], f.es[1])
    if (Object.keys(patch).length) {
      const { error } = await db.from('training_items').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', it.id)
      if (!error) textsFilled++
    }
  }
  if (modulesCreated || rolesAdded) { const r = await writeModules(next, by); if (!r.ok) return { ok: false, error: r.error || 'could not save the modules' } }
  return { ok: true, itemsCreated, quizzesCreated, modulesCreated, textsFilled }
}
