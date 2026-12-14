import { Injectable, Logger } from '@nestjs/common';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { DemoService } from '../demo/demo.service';
import { RealtimeService } from '../realtime/realtime.service';
import { StoreService } from '../common/store.service';

const DEFAULT_SESSION_ID = 'mcp-demo-session';
const DEMO_COMPANY_ID = 'demo-try';

/** Static practice profile for get_practice_info (mirrors the demo seed). */
const PRACTICE_INFO = {
  name: 'Northside Dental',
  address: '18 Clifton Park Road, Bristol BS8 2AB',
  phone: '0117 496 0182',
  openingHours: {
    mondayToFriday: '08:00-18:00',
    saturday: '09:00-13:00',
    sundayAndBankHolidays: 'Closed',
    walkIns: 'Welcome, about a 20 minute wait',
  },
  prices: {
    checkUpAndClean: '£60',
    filling: 'from £120',
    teethWhitening: '£180',
    firstConsultation: 'free',
    note: 'All prices include the X-ray. Monthly instalments over 12 months, no interest.',
  },
  treatments: ['Check-ups', 'Hygienist visits', 'Fillings', 'Teeth whitening'],
};

const TOOLS = [
  {
    name: 'ask_receptionist',
    title: 'Ask the AI receptionist',
    description:
      'Ask the Northside Dental AI receptionist a question (hours, prices, treatments, directions). Reuse the same sessionId to continue the same conversation.',
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string', description: 'The question to ask, e.g. "What are your opening hours?"' },
        sessionId: { type: 'string', description: `Optional conversation id. Defaults to "${DEFAULT_SESSION_ID}". Bookings and cancellations apply to this session.` },
      },
      required: ['question'],
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
  },
  {
    name: 'get_practice_info',
    title: 'Get practice info',
    description: 'Opening hours, address, phone, prices and treatments for Northside Dental (demo practice).',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'get_availability',
    title: 'Check free appointment slots',
    description: 'Real free slots for the next days (practice timezone). Use a slot start ISO time to book.',
    inputSchema: {
      type: 'object',
      properties: { days: { type: 'integer', minimum: 1, maximum: 14, description: 'Days ahead to list (default 7).' } },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'book_appointment',
    title: 'Book an appointment',
    description: 'Book a free slot from get_availability for a named visitor. Returns the saved appointment.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Visitor name (letters, spaces, hyphens only).' },
        start: { type: 'string', description: 'Slot start ISO instant from get_availability, e.g. 2026-12-15T09:00:00.000Z.' },
        sessionId: { type: 'string', description: `Optional conversation id. Defaults to "${DEFAULT_SESSION_ID}".` },
      },
      required: ['name', 'start'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  },
  {
    name: 'list_my_appointments',
    title: 'List session appointments',
    description: 'Appointments booked under a session id (defaults to the MCP demo session).',
    inputSchema: {
      type: 'object',
      properties: { sessionId: { type: 'string', description: `Optional conversation id. Defaults to "${DEFAULT_SESSION_ID}".` } },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'cancel_my_appointment',
    title: 'Cancel session appointment',
    description: 'Cancel the appointment booked under a session id (defaults to the MCP demo session).',
    inputSchema: {
      type: 'object',
      properties: { sessionId: { type: 'string', description: `Optional conversation id. Defaults to "${DEFAULT_SESSION_ID}".` } },
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  },
  {
    name: 'list_all_appointments',
    title: 'List all bookings (admin)',
    description: 'ADMIN ONLY (requires Bearer admin token): every booking for the practice, newest first.',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Max rows (default 50).' } },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'list_conversations',
    title: 'List conversations (admin)',
    description: 'ADMIN ONLY (requires Bearer admin token): recent visitor conversations with status.',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Max rows (default 50).' } },
    },
    annotations: { readOnlyHint: true },
  },
];

function textResult(payload: unknown) {
  return { content: [{ type: 'text' as const, text: typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2) }] };
}

function errorResult(message: string) {
  return { content: [{ type: 'text' as const, text: message }], isError: true };
}

/**
 * MCP server for the AI Receptionist (Streamable HTTP, stateless).
 * A fresh SDK server + transport per request — safe on serverless hosts,
 * same pattern as the HireMe MCP server. Public tools mirror the open demo
 * endpoints; admin tools require a Bearer admin JWT (verified exactly like
 * the realtime gateway via RealtimeService.resolveAuth).
 */
@Injectable()
export class McpService {
  private readonly logger = new Logger(McpService.name);

  constructor(
    private demoService: DemoService,
    private realtimeService: RealtimeService,
    private store: StoreService,
  ) {}

  async handleRequest(req: any, res: any): Promise<void> {
    const authHeader: string | undefined = req.headers?.authorization;
    const server = new Server(
      { name: 'receptionist-mcp', version: '1.0.0' },
      { capabilities: { tools: {} } },
    );

    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));
    server.setRequestHandler(CallToolRequestSchema, async (request: any) => {
      const name = request.params?.name as string;
      const args = (request.params?.arguments ?? {}) as Record<string, any>;
      try {
        return await this.dispatch(name, args, authHeader);
      } catch (err) {
        this.logger.warn(`MCP tool ${name} failed: ${(err as Error).message}`);
        return errorResult((err as Error).message || 'Tool call failed');
      }
    });

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on('close', () => {
      transport.close().catch(() => undefined);
      server.close().catch(() => undefined);
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  }

  private sessionIdOf(args: Record<string, any>): string {
    const sid = typeof args.sessionId === 'string' && args.sessionId.trim() ? args.sessionId.trim() : DEFAULT_SESSION_ID;
    return sid.slice(0, 128);
  }

  private async requireAdmin(authHeader?: string) {
    const auth = await this.realtimeService.resolveAuth(authHeader);
    if (!auth || auth.companyId !== DEMO_COMPANY_ID || auth.role !== 'COMPANY_ADMIN') {
      throw new Error('This tool requires an admin Bearer token (demo admin login). Visitors never need a token for the other tools.');
    }
    return auth;
  }

  private clampLimit(value: unknown, fallback = 50): number {
    const n = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : fallback;
    return Math.min(100, Math.max(1, n));
  }

  async dispatch(name: string, args: Record<string, any>, authHeader?: string) {
    try {
      return await this.dispatchInner(name, args, authHeader);
    } catch (err) {
      return errorResult((err as Error).message || 'Tool call failed');
    }
  }

  private async dispatchInner(name: string, args: Record<string, any>, authHeader?: string) {
    switch (name) {
      case 'ask_receptionist': {
        const question = typeof args.question === 'string' ? args.question.trim() : '';
        if (!question) return errorResult('question is required');
        const sessionId = this.sessionIdOf(args);
        const result: any = await this.demoService.ask(sessionId, question.slice(0, 1000));
        return textResult({
          answer: result.response,
          intent: result.intent,
          sessionId,
          note: 'Reuse this sessionId to continue the conversation (bookings/cancels apply to it).',
        });
      }
      case 'get_practice_info':
        return textResult(PRACTICE_INFO);
      case 'get_availability': {
        const days = typeof args.days === 'number' ? Math.min(14, Math.max(1, Math.floor(args.days))) : 7;
        const availability: any = await this.demoService.getAvailability(days);
        return textResult({
          timezone: availability.timezone,
          days: (availability.days || []).map((d: any) => ({
            date: d.date,
            label: d.label,
            slots: (d.slots || []).map((s: any) => ({ start: s.start, time: s.label })),
          })),
        });
      }
      case 'book_appointment': {
        const nameArg = typeof args.name === 'string' ? args.name.trim() : '';
        const start = typeof args.start === 'string' ? args.start.trim() : '';
        if (!nameArg) return errorResult('name is required');
        if (!start) return errorResult('start is required (use a slot start from get_availability)');
        const sessionId = this.sessionIdOf(args);
        const booked: any = await this.demoService.book({ sessionId, start, name: nameArg });
        return textResult({ appointment: booked.appointment, sessionId });
      }
      case 'list_my_appointments': {
        const sessionId = this.sessionIdOf(args);
        const { appointments } = await this.demoService.listAppointments(sessionId);
        return textResult({ sessionId, appointments });
      }
      case 'cancel_my_appointment': {
        const sessionId = this.sessionIdOf(args);
        const result: any = await this.demoService.ask(sessionId, 'cancel my appointment');
        return textResult({ answer: result.response, sessionId });
      }
      case 'list_all_appointments': {
        await this.requireAdmin(authHeader);
        const limit = this.clampLimit(args.limit);
        const { items, total } = await this.store.findAppointmentsByCompany(DEMO_COMPANY_ID, 1, limit);
        return textResult({
          total,
          appointments: items.map((a: any) => ({
            id: a.id,
            customerName: a.customerName,
            startTime: a.startTime,
            status: a.status,
          })),
        });
      }
      case 'list_conversations': {
        await this.requireAdmin(authHeader);
        const limit = this.clampLimit(args.limit);
        const result: any = await this.store.findConversationsByCompany(DEMO_COMPANY_ID, undefined, 1, limit);
        const items = Array.isArray(result) ? result : result.items || [];
        return textResult({
          conversations: items.map((c: any) => ({
            id: c.id,
            title: c.title,
            status: c.status,
            assignedAgentId: c.assignedAgentId ?? null,
            createdAt: c.createdAt,
          })),
        });
      }
      default:
        return errorResult(`Unknown tool: ${name}`);
    }
  }
}
