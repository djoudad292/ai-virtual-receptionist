import { McpService } from './mcp.service';

function textOf(result: any): string {
  return result?.content?.[0]?.text ?? '';
}

describe('McpService.dispatch', () => {
  const demoService: any = {
    ask: jest.fn().mockResolvedValue({ response: 'We are open 08:00-18:00', intent: 'question' }),
    getAvailability: jest.fn().mockResolvedValue({ timezone: 'Europe/London', days: [{ date: '2026-12-15', label: 'Tue 15 Dec', slots: [{ start: '2026-12-15T09:00:00.000Z', label: '09:00' }] }] }),
    book: jest.fn().mockResolvedValue({ appointment: { customerName: 'Jane', dayLabel: 'Tue 15 Dec', time: '09:00', status: 'confirmed' } }),
    listAppointments: jest.fn().mockResolvedValue({ appointments: [] }),
  };
  const realtimeService: any = { resolveAuth: jest.fn().mockResolvedValue(null) };
  const store: any = {
    findAppointmentsByCompany: jest.fn().mockResolvedValue({ items: [], total: 0 }),
    findConversationsByCompany: jest.fn().mockResolvedValue({ items: [] }),
  };
  const service = new McpService(demoService, realtimeService, store);

  beforeEach(() => jest.clearAllMocks());

  it('ask_receptionist defaults the session and returns the answer', async () => {
    const result: any = await service.dispatch('ask_receptionist', { question: 'What are your opening hours?' });
    expect(demoService.ask).toHaveBeenCalledWith('mcp-demo-session', 'What are your opening hours?');
    const parsed = JSON.parse(textOf(result));
    expect(parsed.answer).toContain('08:00');
    expect(parsed.sessionId).toBe('mcp-demo-session');
  });

  it('ask_receptionist rejects an empty question', async () => {
    const result: any = await service.dispatch('ask_receptionist', { question: '  ' });
    expect(result.isError).toBe(true);
    expect(demoService.ask).not.toHaveBeenCalled();
  });

  it('get_practice_info returns the demo practice profile', async () => {
    const result: any = await service.dispatch('get_practice_info', {});
    const parsed = JSON.parse(textOf(result));
    expect(parsed.name).toBe('Northside Dental');
    expect(parsed.prices.teethWhitening).toContain('180');
  });

  it('book_appointment validates name and start', async () => {
    const missing = await service.dispatch('book_appointment', { name: 'Jane' });
    expect((missing as any).isError).toBe(true);
    const ok: any = await service.dispatch('book_appointment', { name: 'Jane', start: '2026-12-15T09:00:00.000Z' });
    expect(JSON.parse(textOf(ok)).appointment.customerName).toBe('Jane');
  });

  it('admin tools require an admin token', async () => {
    const deniedCases = await service.dispatch('list_all_appointments', {}, undefined);
    expect((deniedCases as any).isError).toBe(true);
    expect(store.findAppointmentsByCompany).not.toHaveBeenCalled();

    realtimeService.resolveAuth.mockResolvedValue({ id: 'a1', role: 'COMPANY_ADMIN', companyId: 'demo-try' });
    const ok: any = await service.dispatch('list_all_appointments', {}, 'Bearer x');
    expect((ok as any).isError).toBeUndefined();
    expect(store.findAppointmentsByCompany).toHaveBeenCalledWith('demo-try', 1, 50);
  });

  it('unknown tools return an error result', async () => {
    const result: any = await service.dispatch('nope_tool', {});
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Unknown tool');
  });
});
