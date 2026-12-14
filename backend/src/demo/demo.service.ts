import {
  Injectable,
  OnModuleInit,
  OnModuleDestroy,
  Logger,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { StoreService } from '../common/store.service';
import { StoredDemoIntake } from '../common/store.service';
import {
  AVAILABILITY_HORIZON_DAYS,
  SLOT_MINUTES,
  appointmentsOverlap,
  buildAvailability,
  describeInstant,
  findFreeSlot,
  hoursSummary,
} from '../common/availability';
import { KnowledgeBaseService } from '../knowledge-base/knowledge-base.service';
import { AIService } from '../ai/ai.service';
import { Source } from '../ai/ai.service';
import * as bcrypt from 'bcryptjs';
import { createHash } from 'crypto';

export const DEMO_COMPANY_ID = 'demo-try';
/** Practice-staff demo login (humans only). Visitors/clients never need an
 *  account — chat and booking are fully open. These credentials are shown
 *  on the login page because this deployment is a public demo sandbox with
 *  sample data only. */
export const DEMO_STAFF_EMAIL = 'admin@gmail.com';
export const DEMO_STAFF_PASSWORD = 'admin';
/** Additional demo admin logins (same demo company). */
export const DEMO_STAFF_ALIASES: { email: string; password: string }[] = [
  { email: 'admin@djaouad.is-a.dev', password: 'admin' },
  { email: 'staff@northside.demo', password: 'northside-demo' },
];
export const UPLOAD_TTL_MS = 12 * 60 * 60 * 1000;
const PURGE_INTERVAL_MS = 10 * 60 * 1000;
const INTAKE_CONTEXT_MAX_LEN = 600;

export function buildIntakeContext(row: StoredDemoIntake | null): string | null {
  if (!row) return null;

  const parts: string[] = [];
  if (row.title) parts.push(`title ${row.title}`);
  parts.push(`name ${row.fullName}`);
  if (row.phone) parts.push(`phone ${row.phone}`);
  if (row.email) parts.push(`email ${row.email}`);
  if (row.preferredAt) parts.push(`preferred appointment ${row.preferredAt}`);
  if (row.reason) parts.push(`reason "${row.reason}"`);

  if (parts.length === 0) return null;

  let context = `Visitor details: ${parts.join(', ')}. Use these naturally when relevant.`;
  if (context.length > INTAKE_CONTEXT_MAX_LEN) {
    context = context.slice(0, INTAKE_CONTEXT_MAX_LEN);
  }
  return context;
}

const DEMO_SETTINGS = {
  name: 'Northside Dental',
  phone: '0117 496 0182',
  address: '18 Clifton Park Road, Bristol BS8 2AB',
  hours: hoursSummary(),
  greeting:
    'Hello — you are chatting with Northside Dental. Ask me about opening hours, treatments, prices, or book an appointment.',
  services: [
    'check-ups',
    'hygienist visits',
    'fillings',
    'extractions',
    'crowns',
    'whitening',
    'clear aligners (Invisalign)',
    'implants',
    'veneers',
    'root canals',
    'dentures',
    'bridges',
  ],
  widget: { title: 'Northside Dental', color: '#3b82f6', position: 'right' },
};

const SEED_DOCS: { title: string; content: string }[] = [
  {
    title: 'Opening Hours and Location',
    content: `Northside Dental is located at 18 Clifton Park Road, Bristol BS8 2AB.
Phone: 0117 496 0182.

Our opening hours are:
- Monday to Friday: 08:00–18:00
- Saturday: 09:00–13:00
- Closed on Sundays and bank holidays.

Walk-ins are welcome — expect about a 20 minute wait. Free parking is available at the back of the practice, and the Clifton Down bus stop is a two minute walk away.`,
  },
  {
    title: 'Prices',
    content: `Our prices:
- Check-up and clean: £60
- Filling: from £120
- Teeth whitening: £180
- First consultations: free.

All prices include the X-ray. You can pay in monthly instalments over 12 months with no interest.`,
  },
  {
    title: 'Treatments',
    content: `We provide the following treatments:
- Check-ups
- Hygienist visits
- Fillings
- Extractions
- Crowns
- Teeth whitening
- Clear aligners (Invisalign)
- Dental implants
- Veneers
- Root canals
- Dentures
- Bridges

Most treatments start with a free consultation and X-ray.`,
  },
  {
    title: 'Insurance and Payment',
    content: `We accept the following insurance providers:
- Bupa
- AXA
- Vitality

We are a Denplan practice. All major cards are accepted. You can spread the cost with monthly instalments over 12 months with no interest.`,
  },
  {
    title: 'About the Practice and Emergencies',
    content: `At Northside Dental, our virtual receptionist answers your questions and books appointments. If you need to speak to a person, the practice manager can join the conversation — usually within about 10 minutes during opening hours.

For emergencies: if you have facial swelling, bleeding that will not stop, or difficulty swallowing or breathing, call 0117 496 0182 immediately. Otherwise, booking is available during opening hours.`,
  },
];

const TYPO_MAP: Record<string, string> = {
  opning: 'opening', openning: 'opening', hurs: 'hours', hors: 'hours', hourss: 'hours',
  appoinment: 'appointment', appointement: 'appointment', appontment: 'appointment',
  bokking: 'booking', boooking: 'booking', whitenning: 'whitening', pricee: 'price',
  prces: 'prices', adress: 'address', parkin: 'parking', dentis: 'dentist',
};

/** Normalize common live-typing misspellings (word-boundary, case-insensitive). */
function normalizeTypos(q: string): string {
  return q.replace(/\b([a-z]+)\b/gi, (w) => TYPO_MAP[w.toLowerCase()] ?? w);
}

const URGENT_SYMPTOM_RE =
  /(broken|chipped|cracked).{0,40}(tooth|teeth|molar)|\b(tooth|teeth)\b.{0,40}\b(hurts?|aching|pain)|facial swelling|bleeding( and|\s+it|\s+that)?\s*(will not|won't|won’t|cannot|can't|won’t stop|will not stop)|\bbleeding\b.{0,30}\bstop\b|difficulty (swallowing|breathing)|\babscess\b|\bemergency\b|\burgent(ly)?\b/i;

const SEED_DEPARTMENTS = [
  {
    name: 'Reception',
    description: 'General enquiries, opening hours, directions',
    keywords: ['hour', 'open', 'close', 'when', 'where', 'address', 'location', 'parking', 'phone', 'contact', 'walk-in', 'wait'],
  },
  {
    name: 'Bookings',
    description: 'Appointment scheduling and availability',
    keywords: ['appoint', 'book', 'schedule', 'slot', 'availability', 'when', 'time', 'date', 'free', 'consultation'],
  },
  {
    name: 'Emergencies',
    description: 'Urgent care and after-hours enquiries',
    keywords: ['emergency', 'urgent', 'pain', 'swelling', 'bleeding', 'hurts', 'hurting', 'broken', 'chipped', 'abscess', 'injure', 'immediate'],
  },
];

@Injectable()
export class DemoService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DemoService.name);
  private purgeTimer: NodeJS.Timeout | null = null;

  constructor(
    private store: StoreService,
    private kbService: KnowledgeBaseService,
    private aiService: AIService,
  ) {}

  onModuleInit() {
    void this.seed().catch((err: Error) =>
      this.logger.error(`Demo seed failed: ${err.message}`),
    );
    this.purgeTimer = setInterval(() => {
      void this.purgeExpired().catch((err: Error) =>
        this.logger.error(`Demo purge failed: ${err.message}`),
      );
    }, PURGE_INTERVAL_MS);
    this.purgeTimer.unref();
  }

  async onModuleDestroy() {
    if (this.purgeTimer) {
      clearInterval(this.purgeTimer);
      this.purgeTimer = null;
    }
  }

  async seed() {
    const existing = await this.store.findCompanyById(DEMO_COMPANY_ID);
    if (!existing) {
      await this.store.createCompany({
        id: DEMO_COMPANY_ID,
        name: 'Northside Dental',
        slug: 'demo-try',
        plan: 'demo',
        settings: DEMO_SETTINGS,
      });
    }

    // Demo admin account(s) so the practice team can sign in and see the
    // bookings/conversations visitors create. Dashboard is admin-only;
    // clients/visitors never sign in. Idempotent: created once each.
    const adminLogins = [
      { email: DEMO_STAFF_EMAIL, password: DEMO_STAFF_PASSWORD },
      ...DEMO_STAFF_ALIASES,
    ];
    for (const { email, password } of adminLogins) {
      const staffUser = await this.store.findUserByEmail(email);
      if (!staffUser) {
        await this.store.createUser({
          id: crypto.randomUUID(),
          email,
          password: await bcrypt.hash(password, 10),
          name: 'Admin (Demo)',
          role: 'COMPANY_ADMIN',
          companyId: DEMO_COMPANY_ID,
        });
        this.logger.log(`Demo admin user seeded: ${email}`);
      }
    }

    const docs = await this.store.findDocumentsByCompany(DEMO_COMPANY_ID);
    if (docs.length === 0) {
      for (const doc of SEED_DOCS) {
        await this.kbService.createDocument(DEMO_COMPANY_ID, doc.title, doc.content);
      }
    }

    const departments = await this.store.listDepartments(DEMO_COMPANY_ID);
    if (departments.length === 0) {
      for (const dept of SEED_DEPARTMENTS) {
        await this.store.createDepartment({
          companyId: DEMO_COMPANY_ID,
          name: dept.name,
          description: dept.description,
          keywords: dept.keywords,
        });
      }
    }
  }

  async purgeExpired() {
    await this.store.purgeExpiredDocuments(DEMO_COMPANY_ID);
  }

  /**
   * A demo session *is* its conversation: created on first write, and always
   * owned by the demo tenant (an id from another tenant is rejected here so
   * no endpoint can be used to touch someone else's data).
   */
  private async ensureDemoConversation(sessionId: string) {
    let conversation = await this.store.findConversationById(sessionId);
    if (!conversation) {
      conversation = await this.store.createConversation({
        id: sessionId,
        companyId: DEMO_COMPANY_ID,
        title: 'Public demo session',
        status: 'open',
        metadata: { source: 'public-demo' },
      });
    }
    if (conversation.companyId !== DEMO_COMPANY_ID) {
      throw new BadRequestException('Invalid session');
    }
    return conversation;
  }

  async ask(sessionId: string, question: string) {
    await this.purgeExpired();

    await this.ensureDemoConversation(sessionId);

    await this.store.createMessage({
      id: crypto.randomUUID(),
      conversationId: sessionId,
      senderType: 'user',
      content: question,
    });

    // Typo normalization for live-typed questions (recordings, phones):
    // "opning hurs pls" deflected in live testing because keyword
    // retrieval found no matches. Normalize common misspellings before
    // guards/retrieval; the stored user message keeps the original.
    question = normalizeTypos(question);

    const history = await this.store.findMessagesByConversation(sessionId);

    // Bare greetings get a greeting (the model path deflected "Hello"
    // with a generic "share more details" in live testing).
    if (/^\s*(hi|hello|hey|good (morning|afternoon|evening))\b/i.test(question) && question.trim().length <= 30) {
      const greeting =
        'Hello — you are chatting with Northside Dental. We are open Mon–Fri 08:00–18:00 and Sat 09:00–13:00. I can answer questions about treatments and prices, or book an appointment. What can I do for you?';
      await this.store.createMessage({
        id: crypto.randomUUID(),
        conversationId: sessionId,
        senderType: 'ai',
        content: greeting,
        metadata: { sources: [] },
      });
      return {
        response: greeting,
        source: 'ai',
        confidence: 1,
        intent: 'question',
        department: null,
        lead: null,
        appointment: null,
        actions: [],
        retrievalMode: 'demo-rules',
        sources: [],
      };
    }

    // French basics: the English retrieval path deflects French questions.
    // Answer the common ones (hours, prices, booking) in French directly.
    if (/\b(bonjour|bonsoir|horaires|prix|tarifs?|combien|coute|coûte|rendez-vous|rdv|ouvert|dentiste)\b/i.test(question) && !/\bannuler\b/i.test(question)) {
      const fr = /\b(horaires|ouvert|quand)\b/i.test(question)
        ? 'Nous sommes ouverts du lundi au vendredi de 08:00 à 18:00, et le samedi de 09:00 à 13:00. Nous sommes fermés le dimanche et les jours fériés. Les visites sans rendez-vous sont acceptées (attente d\u2019environ 20 minutes).'
        : /\b(prix|tarifs?|combien|coute|coûte)\b/i.test(question)
          ? 'Nos tarifs : contrôle et nettoyage £60, soin (obturation) à partir de £120, blanchiment £180, première consultation gratuite. Paiement en mensualités sur 12 mois sans intérêts possible.'
          : /\b(rendez-vous|rdv)\b/i.test(question)
            ? 'Je peux prendre rendez-vous pour vous. Dites-moi “je veux un rendez-vous” et choisissez un créneau libre, ou appelez-nous au 0117 496 0182.'
            : 'Bonjour — bienvenue chez Northside Dental. Je peux vous renseigner sur nos horaires et tarifs, ou prendre rendez-vous. Que puis-je faire pour vous ?';
      await this.store.createMessage({
        id: crypto.randomUUID(),
        conversationId: sessionId,
        senderType: 'ai',
        content: fr,
        metadata: { sources: [] },
      });
      return {
        response: fr,
        source: 'ai',
        confidence: 1,
        intent: /\b(rendez-vous|rdv)\b/i.test(question) ? 'appointment' : 'question',
        department: null,
        lead: null,
        appointment: null,
        actions: [],
        retrievalMode: 'demo-rules',
        sources: [],
      };
    }

    // Cancel / reschedule: actually cancel this session's appointment
    // (previously these returned a generic info chunk with no action).
    if (/\b(cancel|cancellation|annuler|annulation|reschedule|rebook|move my appointment|reporter|déplacer|deplacer)\b/i.test(question)) {
      const isReschedule = /\b(reschedule|rebook|move|reporter|déplacer|deplacer)\b/i.test(question);
      const fr = /\b(annuler|annulation|reporter|déplacer|deplacer)\b/i.test(question);
      const now = new Date();
      const upcoming = await this.store.findAppointmentsBetween(
        DEMO_COMPANY_ID,
        now.toISOString(),
        new Date(now.getTime() + 14 * 24 * 3600_000).toISOString(),
      );
      const mine = upcoming.filter((a: any) => a.conversationId === sessionId);
      let reply: string;
      if (mine.length) {
        for (const appt of mine) {
          await this.store.updateAppointment(appt.id, { status: 'cancelled' });
        }
        const conv = await this.store.findConversationById(sessionId);
        if (conv) {
          await this.store.updateConversation(sessionId, {
            metadata: { ...(conv.metadata || {}), appointmentBooked: false },
          });
        }
        const when = mine[0].startTime ? describeInstant(mine[0].startTime as any) : null;
        const whenText = when ? `${when.dayLabel ?? ''} ${when.time ?? ''}`.trim() : 'your upcoming appointment';
        reply = fr
          ? `C\u2019est fait — votre rendez-vous (${whenText}) est annulé. Dites-moi “rendez-vous” pour en choisir un nouveau.`
          : isReschedule
            ? `Done — I cancelled your appointment (${whenText}). Type "book an appointment" and pick a new slot whenever you're ready.`
            : `Done — your appointment (${whenText}) is cancelled. Type "book an appointment" if you'd like to rebook.`;
      } else {
        reply = fr
          ? 'Je ne vois pas de rendez-vous pour cette session. Pour annuler, appelez-nous au 0117 496 0182.'
          : 'I don\u2019t see an appointment booked in this session to cancel. If you booked by phone, call us on 0117 496 0182 and we\u2019ll cancel it right away.';
      }
      await this.store.createMessage({
        id: crypto.randomUUID(),
        conversationId: sessionId,
        senderType: 'ai',
        content: reply,
        metadata: { sources: [] },
      });
      return {
        response: reply,
        source: 'ai',
        confidence: 1,
        intent: 'appointment',
        department: null,
        lead: null,
        appointment: null,
        actions: [],
        retrievalMode: 'demo-rules',
        sources: [],
      };
    }

    // Spanish basics (same rationale as French): greeting/hours/prices/booking.
    if (/\b(hola|buenas|horario|horarios|precio|precios|cuesta|cuestan|cita|reservar|abierto|dentista|gracias)\b/i.test(question)) {
      const es = /\b(horario|horarios|abierto)\b/i.test(question)
        ? 'Estamos abiertos de lunes a viernes de 08:00 a 18:00, y los sábados de 09:00 a 13:00. Cerramos domingos y festivos. Se aceptan visitas sin cita (espera de unos 20 minutos).'
        : /\b(precio|precios|cuesta|cuestan)\b/i.test(question)
          ? 'Nuestros precios: revisión y limpieza £60, empaste desde £120, blanqueamiento £180, primera consulta gratuita. Pago a plazos en 12 meses sin intereses disponible.'
          : /\b(cita|reservar)\b/i.test(question)
            ? 'Puedo reservar una cita para usted. Escriba "quiero una cita" y elija un hueco libre, o llámenos al 0117 496 0182.'
            : 'Hola — bienvenido a Northside Dental. Puedo informarle sobre nuestros horarios y precios, o reservar una cita. ¿En qué puedo ayudarle?';
      await this.store.createMessage({
        id: crypto.randomUUID(),
        conversationId: sessionId,
        senderType: 'ai',
        content: es,
        metadata: { sources: [] },
      });
      return {
        response: es,
        source: 'ai',
        confidence: 1,
        intent: /\b(cita|reservar)\b/i.test(question) ? 'appointment' : 'question',
        department: null,
        lead: null,
        appointment: null,
        actions: [],
        retrievalMode: 'demo-rules',
        sources: [],
      };
    }

    // Hours/price questions (combined or single-topic): answer
    // deterministically with the exact practice facts instead of whichever
    // retrieved chunk wins or an LLM paraphrase ("8:00 AM to 6:00 PM").
    const isUrgent = URGENT_SYMPTOM_RE.test(question);
    const asksHours = !isUrgent && /\b(opening|hours|hour|open|close|closing)\b/i.test(question);
    const asksPrice = !isUrgent && /\b(price|prices|much|cost|whitening|charge|fee)\b/i.test(question);
    if (asksHours || asksPrice) {
      const hoursPart =
        'Opening hours — Monday to Friday 08:00–18:00, Saturday 09:00–13:00, closed Sundays and bank holidays. Walk-ins are welcome (about a 20 minute wait).';
      const pricePart =
        'Prices — check-up and clean £60, filling from £120, teeth whitening £180, first consultations free. All prices include the X-ray, and you can pay in monthly instalments over 12 months with no interest.';
      const both = `Based on our information: ${[asksHours ? hoursPart : '', asksPrice ? pricePart : ''].filter(Boolean).join(' ')} We are at 18 Clifton Park Road, Bristol BS8 2AB — phone 0117 496 0182.`;
      await this.store.createMessage({
        id: crypto.randomUUID(),
        conversationId: sessionId,
        senderType: 'ai',
        content: both,
        metadata: { sources: [] },
      });
      return {
        response: both,
        source: 'ai',
        confidence: 1,
        intent: 'question',
        department: null,
        lead: null,
        appointment: null,
        actions: [],
        retrievalMode: 'demo-rules',
        sources: [],
      };
    }

    // Deterministic urgent-symptom triage: the LLM/fallback path answers
    // these with a generic deflection, which is wrong for a broken,
    // painful tooth. Match symptom phrases and answer with red-flag
    // guidance + the practice phone before any model call.
    if (URGENT_SYMPTOM_RE.test(question)) {
      const triage =
        'Sorry to hear that — a broken or painful tooth should be seen promptly. ' +
        'If you have facial swelling, bleeding that will not stop, or difficulty swallowing or breathing, call 0117 496 0182 immediately. ' +
        'Otherwise I can book you the earliest available appointment, or put you through to a member of the team. Would you like me to book the next free slot?';
      await this.store.createMessage({
        id: crypto.randomUUID(),
        conversationId: sessionId,
        senderType: 'ai',
        content: triage,
        metadata: { sources: [], intent: 'escalate' },
      });
      return {
        response: triage,
        source: 'ai',
        confidence: 1,
        intent: 'escalate',
        department: 'Emergencies',
        lead: null,
        appointment: null,
        actions: [],
        retrievalMode: 'demo-rules',
        sources: [],
      };
    }

    // Human takeover: a practice team member is replying from the admin
    // inbox — the AI stays silent (urgent triage above still applies) and
    // the visitor gets a holding reply. Human messages reach the demo
    // widget via the realtime poll; this reply makes the pause visible.
    const convNow = await this.store.findConversationById(sessionId);
    if ((convNow?.metadata as any)?.agentTakeover) {
      const holding =
        'Thanks for your message — a member of our team is in this conversation now and will reply here shortly. (The AI receptionist has paused.)';
      await this.store.createMessage({
        id: crypto.randomUUID(),
        conversationId: sessionId,
        senderType: 'ai',
        content: holding,
        metadata: { sources: [] },
      });
      return {
        response: holding,
        source: 'ai',
        confidence: 1,
        intent: 'question',
        department: null,
        lead: null,
        appointment: null,
        actions: [],
        retrievalMode: 'demo-rules',
        sources: [],
      };
    }

    const intakeContext = buildIntakeContext(await this.store.findDemoIntakeBySession(sessionId));
    const prompt = intakeContext ? `${intakeContext}\n\n${question}` : question;

    const result = await this.aiService.generateResponse(
      DEMO_COMPANY_ID,
      prompt,
      history,
      sessionId,
      { mode: 'receptionist' },
    );

    await this.store.createMessage({
      id: crypto.randomUUID(),
      conversationId: sessionId,
      senderType: result.source === 'escalate' ? 'system' : 'ai',
      content: result.response,
      metadata: { sources: result.sources || [] },
    });

    return {
      response: result.response,
      source: result.source,
      confidence: result.confidence,
      intent: result.intent,
      department: result.department,
      lead: result.lead,
      appointment: result.appointment,
      actions: result.actions ?? [],
      retrievalMode: result.retrievalMode || 'vector',
      sources: (result.sources || []).map((s: Source) => ({
        chunkText: (s.chunkText || '').slice(0, 400),
        similarity: s.similarity,
        documentTitle: s.documentTitle,
      })),
    };
  }

  /**
   * Optional cloned-voice TTS via ElevenLabs. Env-gated: returns null when
   * ELEVENLABS_API_KEY / ELEVENLABS_VOICE_ID are not configured (the widget
   * then falls back to the browser's built-in voice). The API key stays
   * server-side; the browser only ever receives audio bytes.
   */
  async synthesizeSpeech(text: string): Promise<Buffer | null> {
    const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 500);
    if (!clean) return null;

    // Fish Audio cloned voice (free tier) is preferred; ElevenLabs is the
    // fallback provider. Generated audio is cached by (provider, voice,
    // text) — demo replies repeat constantly (hours/prices/greetings), so
    // repeats never consume provider credits again.
    const fishKey = process.env.FISH_API_KEY;
    const fishVoice = process.env.FISH_VOICE_ID;
    const elKey = process.env.ELEVENLABS_API_KEY;
    const elVoice = process.env.ELEVENLABS_VOICE_ID;
    const provider = fishKey && fishVoice ? 'fish' : elKey && elVoice ? 'elevenlabs' : null;
    if (!provider) return null;

    const cacheKey = createHash('sha256')
      .update(`${provider}:${provider === 'fish' ? fishVoice : elVoice}:${clean}`)
      .digest('hex');
    const cached = await this.store.getTtsCache(cacheKey).catch(() => null);
    if (cached) return cached;

    let audio: Buffer;
    if (provider === 'fish') {
      const res = await fetch('https://api.fish.audio/v1/tts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${fishKey}`,
          'Content-Type': 'application/json',
          model: process.env.FISH_MODEL_ID || 's3-pro-free',
        },
        body: JSON.stringify({ text: clean, reference_id: fishVoice, format: 'mp3' }),
      });
      if (!res.ok) {
        throw new Error(`Fish TTS HTTP ${res.status}: ${(await res.text()).slice(0, 150)}`);
      }
      audio = Buffer.from(await res.arrayBuffer());
    } else {
      const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(elVoice!)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'audio/mpeg',
          'xi-api-key': elKey!,
        },
        body: JSON.stringify({
          text: clean,
          model_id: process.env.ELEVENLABS_MODEL_ID || 'eleven_multilingual_v2',
          voice_settings: { stability: 0.5, similarity_boost: 0.75 },
        }),
      });
      if (!res.ok) {
        throw new Error(`ElevenLabs TTS HTTP ${res.status}: ${(await res.text()).slice(0, 150)}`);
      }
      audio = Buffer.from(await res.arrayBuffer());
    }

    await this.store.setTtsCache(cacheKey, audio).catch(() => undefined);
    return audio;
  }

  /**
   * Free slots the practice can actually honour: opening hours minus the
   * appointments already stored, in the practice's own timezone. Nothing is
   * invented here — if a slot is not in this list it is not bookable.
   */
  async getAvailability(days?: number) {
    await this.purgeExpired();
    const now = new Date();
    const horizonEnd = new Date(now.getTime() + (AVAILABILITY_HORIZON_DAYS + 7) * 86_400_000);
    const busy = await this.store.findAppointmentsBetween(
      DEMO_COMPANY_ID,
      now.toISOString(),
      horizonEnd.toISOString(),
    );
    return buildAvailability({ now, days, busy });
  }

  /**
   * Persist an appointment against a real free slot. Throws 409 when the slot
   * is outside hours, off-grid, in the past, or already taken — the caller
   * only ever reports a booking that exists in the database.
   */
  async book(input: { sessionId: string; start: string; name: string; title?: string }) {
    await this.purgeExpired();
    const conversation = await this.ensureDemoConversation(input.sessionId);

    const now = new Date();
    const horizonEnd = new Date(now.getTime() + (AVAILABILITY_HORIZON_DAYS + 7) * 86_400_000);
    const busy = await this.store.findAppointmentsBetween(
      DEMO_COMPANY_ID,
      now.toISOString(),
      horizonEnd.toISOString(),
    );
    const slot = findFreeSlot(input.start, { now, days: 14, busy });
    if (!slot) {
      throw new ConflictException('That time is no longer available. Please pick another slot.');
    }

    const start = new Date(slot.start);
    const created = await this.store.createAppointment({
      id: crypto.randomUUID(),
      companyId: DEMO_COMPANY_ID,
      conversationId: input.sessionId,
      customerName: input.name,
      title: input.title || 'Appointment',
      startTime: start.toISOString(),
      endTime: new Date(start.getTime() + SLOT_MINUTES * 60_000).toISOString(),
      status: 'confirmed',
    });

    // Two sessions can clear findFreeSlot in the same instant — re-read the
    // window after the insert and undo ours if somebody else won it.
    const window = await this.store.findAppointmentsBetween(
      DEMO_COMPANY_ID,
      created.startTime,
      created.endTime,
    );
    const clash = window.find((a) => a.id !== created.id && appointmentsOverlap(a, created));
    if (clash) {
      await this.store.updateAppointment(created.id, { status: 'cancelled' });
      throw new ConflictException('That time was just taken. Please pick another slot.');
    }

    // Same flag the AI booking path sets, so a session cannot book twice.
    await this.store.updateConversation(input.sessionId, {
      metadata: { ...(conversation.metadata || {}), appointmentBooked: true },
    });

    const described = describeInstant(created.startTime);
    return {
      appointment: {
        id: created.id,
        start: created.startTime,
        end: created.endTime,
        date: described?.date ?? null,
        dayLabel: described?.dayLabel ?? null,
        time: described?.time ?? slot.label,
        customerName: created.customerName,
        title: created.title,
        status: created.status,
      },
    };
  }

  async upload(file: Express.Multer.File, validation: { ext: string; isPdf: boolean; title: string }, extracted: { content: string; pageCount: number }) {
    await this.purgeExpired();

    const doc = await this.kbService.createDocument(
      DEMO_COMPANY_ID,
      validation.title,
      extracted.content,
      {
        filename: file.originalname,
        mime: file.mimetype || (validation.isPdf ? 'application/pdf' : 'text/plain'),
        sizeBytes: file.size,
      },
    );

    if (!doc) {
      throw new BadRequestException('Failed to create document');
    }

    const expiresAt = new Date(Date.now() + UPLOAD_TTL_MS);
    await this.store.updateDocument(doc.id, { expiresAt });

    return { id: doc.id, title: validation.title, expiresAt };
  }

  async listDocuments() {
    await this.purgeExpired();
    const docs = await this.store.findTemporaryDocuments(DEMO_COMPANY_ID);
    return {
      documents: docs.map((d) => ({
        id: d.id,
        title: d.title,
        expiresAt: d.expiresAt,
        createdAt: d.createdAt,
      })),
    };
  }

  async listAppointments(sessionId?: string) {
    if (sessionId) {
      const conv = await this.store.findConversationById(sessionId);
      if (conv && conv.companyId !== DEMO_COMPANY_ID) {
        throw new BadRequestException('Invalid session');
      }
      if (!conv) {
        // No conversation yet (page just loaded) — nothing can be booked.
        return { appointments: [] };
      }
    }

    const { items } = await this.store.findAppointmentsByCompany(DEMO_COMPANY_ID, 1, 20);
    const mine = sessionId
      ? items.filter((a: { conversationId?: string | null }) => a.conversationId === sessionId)
      : items;
    // Cancel sets status='cancelled' (rows are kept for the practice
    // dashboard), but the visitor's "This session" list must not keep
    // showing a booking the receptionist just cancelled.
    const appointments = mine.filter((a: { status?: string | null }) => {
      const s = String(a.status ?? '').toLowerCase();
      return s !== 'cancelled' && s !== 'canceled';
    });
    return { appointments };
  }

  async listLeads(sessionId?: string) {
    if (sessionId) {
      const conv = await this.store.findConversationById(sessionId);
      if (conv && conv.companyId !== DEMO_COMPANY_ID) {
        throw new BadRequestException('Invalid session');
      }
      if (!conv) {
        // No conversation yet (page just loaded) — nothing can be captured.
        return { leads: [] };
      }
    }

    const { items } = await this.store.findLeadsByCompany(DEMO_COMPANY_ID, 1, 20);
    const leads = sessionId
      ? items.filter((l: { conversationId?: string | null }) => l.conversationId === sessionId)
      : items;
    return {
      leads: leads.map((l) => ({
        id: l.id,
        name: l.name,
        email: l.email,
        phone: l.phone,
        status: l.status,
        createdAt: l.createdAt,
      })),
    };
  }

  async upsertIntake(data: {
    sessionId: string;
    title: string;
    fullName: string;
    phone: string | null;
    email: string | null;
    preferredAt: string | null;
    reason: string | null;
  }): Promise<StoredDemoIntake> {
    return this.store.upsertDemoIntake({
      sessionId: data.sessionId,
      title: data.title || null,
      fullName: data.fullName,
      phone: data.phone,
      email: data.email,
      preferredAt: data.preferredAt,
      reason: data.reason,
    });
  }

  async findIntakeBySession(sessionId: string): Promise<StoredDemoIntake | null> {
    return this.store.findDemoIntakeBySession(sessionId);
  }
}
