import { Controller, Delete, Get, Post, Req, Res } from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { McpService } from './mcp.service';

/**
 * MCP endpoint (Streamable HTTP, stateless, JSON responses).
 * A fresh SDK server+transport per request — see McpService. GET/DELETE
 * are rejected like the HireMe MCP server: POST only.
 */
@Controller('mcp')
// Skip the strict (10/min) tracker: an MCP handshake + tool calls legitimately
// burst past it. The 60/min default limit below still protects the endpoint.
@SkipThrottle({ strict: true })
@Throttle({ default: { limit: 60, ttl: 60000 } })
export class McpController {
  constructor(private readonly mcpService: McpService) {}

  @Post()
  async handle(@Req() req: any, @Res() res: any): Promise<void> {
    try {
      await this.mcpService.handleRequest(req, res);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[mcp] error handling request:', err);
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal error' }, id: null });
      }
    }
  }

  @Get()
  methodNotAllowed(@Res() res: any): void {
    res.status(405).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Stateless MCP: POST only' }, id: null });
  }

  @Delete()
  noSessions(@Res() res: any): void {
    res.status(405).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Stateless MCP: no sessions' }, id: null });
  }
}
