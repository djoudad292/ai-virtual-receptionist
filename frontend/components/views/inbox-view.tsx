'use client'

import { useEffect, useState, useRef } from 'react'
import { useAuth } from '@/lib/auth-context'
import { apiFetch, getSocketUrl, paginate, restSendMessage, restPollMessages, probeWsSupport } from '@/lib/api'
import { useToast } from '@/components/toast'
import { Send, Loader2, UserCheck, CheckCircle, ArrowLeft, Sparkles, PhoneCall, Plus, Bot } from 'lucide-react'
import { io, Socket } from 'socket.io-client'
import InboxAiTalk from '@/components/views/inbox-ai-talk'

interface Conversation {
  id: string
  title: string
  status: string
  handledBy: string | null
  assignedAgentId?: string | null
  lastMessage?: string
  createdAt: string
  updatedAt: string
}

interface Source {
  chunkText: string
  similarity: number
  documentTitle?: string | null
}

interface AiStep {
  node: 'rag' | 'agent' | 'tools' | 'parse'
  label: string
  detail?: Record<string, unknown>
}

interface AiMetadata {
  sources?: Source[]
  intent?: string
  confidence?: number
  department?: string | null
  source?: 'ai' | 'escalate'
  /** 'vector' | 'keyword-degraded' | 'hash-fallback' — how the answer was grounded */
  retrievalMode?: string
  lead?: { name?: string | null; email?: string | null; phone?: string | null } | null
  appointment?: { date?: string | null; time?: string | null; title?: string | null } | null
  steps?: AiStep[]
}

interface Message {
  id: string
  content: string
  senderType: 'user' | 'ai' | 'agent' | 'system'
  senderId?: string
  conversationId?: string
  createdAt: string
  metadata?: AiMetadata
}

function SourcesList({ sources }: { sources: Source[] }) {
  const [open, setOpen] = useState(false)
  const titles = sources
    .map((s) => s.documentTitle || s.chunkText.slice(0, 60))
    .filter((v, i, a) => a.indexOf(v) === i)
    .slice(0, 5)
  if (!titles.length) return null
  return (
    <div className="mt-1.5 border-t border-border/50 pt-1">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="text-[11px] font-medium text-muted-foreground hover:text-foreground transition-colors"
      >
        {open ? '▾' : '▸'} Sources ({titles.length})
      </button>
      {open && (
        <ul className="mt-1 space-y-0.5">
          {titles.map((t, i) => (
            <li key={i} className="text-[11px] text-muted-foreground/80">• {t}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

function AiOutputPanel({ metadata }: { metadata: AiMetadata }) {
  // Older rows stored confidence as a numeric string; normalize before formatting.
  const conf = metadata.confidence == null ? NaN : Number(metadata.confidence)
  const hasPanelData = Boolean(
    metadata.intent ||
    metadata.source ||
    metadata.steps?.length ||
    metadata.confidence !== undefined ||
    metadata.department ||
    metadata.retrievalMode ||
    metadata.lead ||
    metadata.appointment
  )
  if (!hasPanelData) return null

  const summaryParts = ['AI output']
  if (metadata.appointment) summaryParts.push('appointment')
  if (Number.isFinite(conf)) summaryParts.push(conf.toFixed(2))
  if (metadata.sources?.length) summaryParts.push(`${metadata.sources.length} sources`)

  const truncateString = (str: string, max = 500) => str.length > max ? str.slice(0, max) + '…' : str
  const stringifyDetail = (detail?: Record<string, unknown>) => {
    if (!detail) return ''
    return JSON.stringify(detail, (_, v) =>
      typeof v === 'string' ? truncateString(v) : v, 2)
  }

  const nodeChipStyles: Record<string, string> = {
    rag: 'bg-violet/10 text-violet border-violet/30',
    agent: 'bg-primary/10 text-primary border-primary/30',
    tools: 'bg-orange/10 text-orange border-orange/30',
    parse: 'bg-success/10 text-success border-success/30',
  }

  return (
    <details className="mt-2 border-t border-border/50 pt-2" open={false}>
      <summary className="flex items-center gap-2 text-[11px] font-medium text-muted-foreground hover:text-foreground cursor-pointer select-none">
        <span className="flex items-center gap-1">
          <span className="text-[10px]">▸</span>
          {summaryParts.join(' · ')}
        </span>
      </summary>
      <div className="mt-2 space-y-3 text-[11px]">
        {(metadata.source || metadata.confidence !== undefined || metadata.intent || metadata.department || metadata.retrievalMode) && (
          <div className="space-y-1.5 text-muted-foreground/90">
            <p className="font-medium text-foreground">Result</p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
              {metadata.source && (
                <>
                  <dt className="text-muted-foreground">Source</dt>
                  <dd className="font-mono">
                    <span className={`inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-medium border ${
                      metadata.source === 'ai'
                        ? 'bg-primary/10 text-primary border-primary/30'
                        : 'bg-warning/10 text-warning border-warning/30'
                    }`}>
                      {metadata.source}
                    </span>
                  </dd>
                </>
              )}
              {Number.isFinite(conf) && (
                <>
                  <dt className="text-muted-foreground">Confidence</dt>
                  <dd className="font-mono">
                    {(conf * 100).toFixed(1)}%
                  </dd>
                </>
              )}
              {metadata.intent && (
                <>
                  <dt className="text-muted-foreground">Intent</dt>
                  <dd className="font-mono">{metadata.intent}</dd>
                </>
              )}
              {metadata.department && (
                <>
                  <dt className="text-muted-foreground">Department</dt>
                  <dd className="font-mono">{metadata.department}</dd>
                </>
              )}
              {metadata.retrievalMode && (
                <>
                  <dt className="text-muted-foreground">Retrieval</dt>
                  <dd>
                    <span className={`inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-medium border ${
                      metadata.retrievalMode === 'vector'
                        ? 'bg-success/10 text-success border-success/30'
                        : 'bg-warning/10 text-warning border-warning/30'
                    }`}>
                      {metadata.retrievalMode}
                    </span>
                  </dd>
                </>
              )}
            </dl>
          </div>
        )}

        {metadata.lead && (metadata.lead.name || metadata.lead.email || metadata.lead.phone) && (
          <div className="space-y-1.5 text-muted-foreground/90">
            <p className="font-medium text-foreground">Captured lead</p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
              {metadata.lead.name && (
                <>
                  <dt className="text-muted-foreground">Name</dt>
                  <dd>{metadata.lead.name}</dd>
                </>
              )}
              {metadata.lead.email && (
                <>
                  <dt className="text-muted-foreground">Email</dt>
                  <dd>{metadata.lead.email}</dd>
                </>
              )}
              {metadata.lead.phone && (
                <>
                  <dt className="text-muted-foreground">Phone</dt>
                  <dd>{metadata.lead.phone}</dd>
                </>
              )}
            </dl>
          </div>
        )}

        {metadata.appointment && (metadata.appointment.date || metadata.appointment.time || metadata.appointment.title) && (
          <div className="space-y-1.5 text-muted-foreground/90">
            <p className="font-medium text-foreground">Captured appointment</p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
              {metadata.appointment.title && (
                <>
                  <dt className="text-muted-foreground">Title</dt>
                  <dd>{metadata.appointment.title}</dd>
                </>
              )}
              {metadata.appointment.date && (
                <>
                  <dt className="text-muted-foreground">Date</dt>
                  <dd>{metadata.appointment.date}</dd>
                </>
              )}
              {metadata.appointment.time && (
                <>
                  <dt className="text-muted-foreground">Time</dt>
                  <dd>{metadata.appointment.time}</dd>
                </>
              )}
            </dl>
          </div>
        )}

        {metadata.sources?.length && (
          <div className="space-y-1.5 text-muted-foreground/90">
            <p className="font-medium text-foreground">Sources</p>
            <ul className="space-y-1">
              {metadata.sources.map((s, i) => (
                <details key={i} className="group">
                  <summary className="flex items-center gap-2 cursor-pointer">
                    <span className="font-mono">{s.documentTitle || `Chunk ${i + 1}`}</span>
                    <span className="text-[10px] text-muted-foreground/60">
                      {(s.similarity * 100).toFixed(0)}%
                    </span>
                  </summary>
                  <p className="mt-1 ml-4 text-[10px] text-muted-foreground/70 font-mono whitespace-pre-wrap">
                    {s.chunkText}
                  </p>
                </details>
              ))}
            </ul>
          </div>
        )}

        {metadata.steps?.length && (
          <div className="space-y-1.5 text-muted-foreground/90">
            <p className="font-medium text-foreground">Trace</p>
            <ol className="space-y-2">
              {metadata.steps.map((step, i) => (
                <li key={i} className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className={`inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-medium border ${
                      nodeChipStyles[step.node] || 'bg-muted text-muted-foreground border-border'
                    }`}>
                      {step.node}
                    </span>
                    <span className="font-medium text-foreground">{step.label}</span>
                  </div>
                  {step.detail && (
                    <pre className="ml-6 text-[10px] text-muted-foreground/70 font-mono overflow-x-auto whitespace-pre-wrap">
                      {stringifyDetail(step.detail)}
                    </pre>
                  )}
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
    </details>
  )
}

export default function InboxView() {
  const { isAuthenticated, token, user } = useAuth()
  const { addToast } = useToast()
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [selectedConv, setSelectedConv] = useState<string | null>(null)
  const [aiTalkOpen, setAiTalkOpen] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const [messages, setMessages] = useState<Message[]>([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(true)
  const [messagesLoading, setMessagesLoading] = useState(false)
  const [, setSocket] = useState<Socket | null>(null)
  const socketRef = useRef<Socket | null>(null)
  const selectedConvRef = useRef<string | null>(null)
  selectedConvRef.current = selectedConv
  const [search, setSearch] = useState('')
  const [suggesting, setSuggesting] = useState(false)
  const [isThinking, setIsThinking] = useState(false)
  const [restMode, setRestMode] = useState(false)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const messagesContainerRef = useRef<HTMLDivElement>(null)
  const messagesRef = useRef<Message[]>([])
  messagesRef.current = messages

  useEffect(() => {
    if (isAuthenticated) {
      apiFetch('/conversations')
        .then((data) => setConversations(paginate<Conversation>(data).items))
        .catch(() => addToast('Failed to load conversations', 'error'))
        .finally(() => setLoading(false))
    }
  }, [isAuthenticated, reloadKey, addToast])

  useEffect(() => {
    if (!selectedConv) return
    setMessagesLoading(true)
    apiFetch(`/conversations/${selectedConv}/messages`)
      .then((data) => setMessages(Array.isArray(data) ? data : data.messages || []))
      .catch(() => addToast('Failed to load messages', 'error'))
      .finally(() => setMessagesLoading(false))
  }, [selectedConv, addToast])

  useEffect(() => {
    let disposed = false
    let active: Socket | null = null

    probeWsSupport().then((supported) => {
      if (disposed) return
      // Health says the host has no WebSockets (e.g. Vercel serverless) —
      // go straight to REST polling instead of earning a connect_error.
      if (supported === false) {
        setRestMode(true)
        return
      }
      const s = io(getSocketUrl(), {
        transports: ['websocket', 'polling'],
        timeout: 15000,
        auth: { token: token || '' },
      })
      active = s
      s.on('connect', () => { setSocket(s); socketRef.current = s; setRestMode(false) })
      s.on('connect_error', () => {
        // Serverless backends have no WebSockets — switch to REST polling.
        setRestMode(true)
      })
      s.on('disconnect', () => {
        // The socket died mid-session: stop emitting into it. Polling below
        // keeps the thread live; a successful reconnect flips this back.
        setRestMode(true)
      })
      s.on('newMessage', (msg: Message) => {
        if (msg.conversationId && msg.conversationId !== selectedConvRef.current) return
        setMessages((prev) => {
          if (prev.some((m) => m.id === msg.id)) return prev
          return [...prev, msg]
        })
      })
      s.on('aiResponse', (data: { message: Message }) => {
        if (data?.message) {
          if (data.message.conversationId && data.message.conversationId !== selectedConvRef.current) return
          setMessages((prev) => {
            if (prev.some((m) => m.id === data.message.id)) return prev
            return [...prev, data.message]
          })
        }
      })
      s.on('takeover', () => {
        addToast('Agent has taken over', 'info')
      })
      s.on('aiThinking', (data: { isThinking?: boolean }) => {
        if (data && typeof data.isThinking === 'boolean') {
          setIsThinking(data.isThinking)
        }
      })
    })

    return () => {
      disposed = true
      active?.disconnect()
      socketRef.current = null
    }
  }, [addToast, token])

  useEffect(() => {
    const s = socketRef.current
    if (!s || !selectedConv) return
    s.emit('joinConversation', { conversationId: selectedConv })
  }, [selectedConv])

  useEffect(() => {
    // Scroll only the messages pane — scrollIntoView also scrolls the
    // window, pushing the thread header under the sticky dashboard header.
    const pane = messagesContainerRef.current
    if (pane) pane.scrollTo({ top: pane.scrollHeight, behavior: 'smooth' })
  }, [messages])

  // REST mode: poll for new messages (other participants / escalations).
  useEffect(() => {
    if (!restMode || !selectedConv) return
    const timer = setInterval(() => {
      const lastId = selectedConvRef.current && messagesRef.current.length
        ? messagesRef.current[messagesRef.current.length - 1]?.id
        : undefined
      restPollMessages(selectedConv, lastId)
        .then((fresh) => {
          if (!fresh.length) return
          setMessages((prev) => {
            const next = [...prev]
            for (const m of fresh) {
              if (!next.some((x) => x.id === m.id)) next.push(m)
            }
            return next
          })
        })
        .catch(() => {})
    }, 4000)
    return () => clearInterval(timer)
  }, [restMode, selectedConv])

  // REST mode (serverless hosts have no WebSockets): also poll the
  // conversation LIST, so a brand-new client session appears here without
  // a manual refresh. The thread poll above only covers the selected one.
  useEffect(() => {
    if (!restMode) return
    const timer = setInterval(() => {
      apiFetch('/conversations')
        .then((data) => setConversations(paginate<Conversation>(data).items))
        .catch(() => {})
    }, 5000)
    return () => clearInterval(timer)
  }, [restMode])

  const sendMessage = async () => {
    if (!input.trim() || !selectedConv) return
    const content = input.trim()
    setInput('')
    const conv = conversations.find((c) => c.id === selectedConv)
    const senderType = conv?.assignedAgentId ? 'agent' : 'user'
    const s = socketRef.current
    if (s && !restMode) {
      s.emit('sendMessage', { conversationId: selectedConv, content, senderType })
      return
    }
    // REST round trip: server replies with user + AI messages together.
    setIsThinking(true)
    try {
      const result = await restSendMessage(selectedConv, content, { senderType })
      setMessages((prev) => {
        const next = [...prev]
        for (const m of [result.userMessage, result.aiMessage]) {
          if (m && !next.some((x) => x.id === m.id)) next.push(m)
        }
        return next
      })
    } catch {
      setInput(content)
      addToast('Failed to send message', 'error')
    } finally {
      setIsThinking(false)
    }
  }

  const handleSuggestReply = async () => {
    if (!selectedConv) return
    setSuggesting(true)
    try {
      const data = await apiFetch(`/conversations/${selectedConv}/suggest-reply`, { method: 'POST' })
      if (data?.reply) {
        setInput(data.reply)
        addToast('Draft generated — review and send', 'success')
      } else {
        addToast('No relevant published documents to draft a reply', 'info')
      }
    } catch {
      addToast('Failed to generate suggestion', 'error')
    } finally {
      setSuggesting(false)
    }
  }

  const handleTakeover = async () => {
    if (!selectedConv) return
    try {
      // Realtime takeover: assigns this agent, posts the takeover system
      // message, and flags the conversation so the demo AI pauses and the
      // visitor widget shows human replies (polled in REST mode).
      const res = await apiFetch(`/realtime/conversations/${selectedConv}/takeover`, { method: 'POST' })
      if (res?.message) {
        setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]))
      }
      setReloadKey((k) => k + 1)
      addToast('You took over this conversation — the AI has paused', 'success')
    } catch {
      addToast('Failed to take over conversation', 'error')
    }
  }

  const handleResumeAi = async () => {
    if (!selectedConv) return
    try {
      const res = await apiFetch(`/realtime/conversations/${selectedConv}/resume-ai`, { method: 'POST' })
      if (res?.id || res?.content) {
        setMessages((prev) => (prev.some((m) => m.id === res.id) ? prev : [...prev, res]))
      }
      setReloadKey((k) => k + 1)
      addToast('AI receptionist resumed this conversation', 'success')
    } catch {
      addToast('Failed to resume AI', 'error')
    }
  }

  const handleResolve = async () => {
    if (!selectedConv) return
    try {
      await apiFetch(`/conversations/${selectedConv}/resolve`, { method: 'PATCH' })
      addToast('Conversation resolved', 'success')
    } catch {
      addToast('Failed to resolve conversation', 'error')
    }
  }

  const handleNewConversation = async () => {
    try {
      const data = await apiFetch('/conversations', {
        method: 'POST',
        body: JSON.stringify({ companyId: user?.companyId, title: 'New Conversation' }),
      })
      if (data?.id) {
        setReloadKey((k) => k + 1)
        setSelectedConv(data.id)
        addToast('New conversation started', 'success')
      }
    } catch {
      addToast('Failed to start new conversation', 'error')
    }
  }

  const selectedConvData = conversations.find((c) => c.id === selectedConv)
  const filteredConversations = conversations.filter((c) =>
    (c.title || '').toLowerCase().includes(search.toLowerCase()) ||
    (c.lastMessage || '').toLowerCase().includes(search.toLowerCase())
  )

  return (
    <div className="flex min-w-0 flex-1 overflow-hidden" style={{ height: 'calc(100vh - 65px)' }}>
      {aiTalkOpen ? (
        <InboxAiTalk token={token || ''} companyId={user?.companyId || ''} onClose={() => { setAiTalkOpen(false); setReloadKey((k) => k + 1) }} />
      ) : (
    
      <>
      <div className={`w-full min-w-0 flex-col border-r border-border lg:flex lg:w-80 xl:w-96 ${selectedConv ? 'hidden' : 'flex'}`}>
        <div className="p-4">
          <div className="mb-3 flex gap-2">
            <button
              type="button"
              onClick={() => { setAiTalkOpen(true); setReloadKey((k) => k + 1) }}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
            >
              <PhoneCall className="h-4 w-4" /> Talk to AI
            </button>
            <button
              type="button"
              onClick={handleNewConversation}
              className="flex items-center justify-center gap-2 rounded-xl border border-border bg-secondary px-4 py-2.5 text-sm font-semibold text-foreground transition-colors hover:bg-accent"
            >
              <Plus className="h-4 w-4" /> New
            </button>
          </div>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search conversations..."
            aria-label="Search conversations"
            className="w-full rounded-xl border border-border bg-secondary px-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary transition-shadow hover:border-primary/30"
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {loading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : filteredConversations.length === 0 ? (
            <div className="py-8 text-center text-sm text-muted-foreground">
              <p>{search ? 'No conversations match your search' : 'No conversations yet'}</p>
              {!search && (
                <p className="mt-2 text-xs text-muted-foreground/60">
                  Tap &ldquo;Talk to your AI&rdquo; above, or embed the widget on your site to get started.
                </p>
              )}
            </div>
          ) : (
            filteredConversations.map((conv) => (
              <button
                key={conv.id}
                onClick={() => setSelectedConv(conv.id)}
                className={`w-full border-b border-border px-4 py-3 text-left transition-colors hover:bg-secondary ${
                  selectedConv === conv.id ? 'bg-secondary' : ''
                }`}
              >
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium text-foreground truncate">
                    {conv.title || 'Untitled Conversation'}
                  </p>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
                    conv.status === 'active' ? 'bg-success/10 text-success' :
                    conv.status === 'resolved' ? 'bg-primary/10 text-primary' :
                    'bg-muted text-muted-foreground'
                  }`}>
                    {conv.status}
                  </span>
                </div>
                {conv.lastMessage && (
                  <p className="mt-1 truncate text-xs text-muted-foreground">{conv.lastMessage}</p>
                )}
                <p className="mt-1 text-xs text-muted-foreground">
                  {new Date(conv.updatedAt || conv.createdAt).toLocaleDateString()}
                </p>
              </button>
            ))
          )}
        </div>
      </div>

      <div className={`flex min-w-0 flex-1 flex-col ${selectedConv ? 'fixed inset-0 z-40 bg-background lg:static lg:z-auto' : 'hidden lg:flex'}`}>
        {!selectedConv ? (
          <div className="flex flex-1 items-center justify-center">
                <div className="text-center">
                  <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-secondary">
                    <Sparkles className="h-8 w-8 text-primary" />
                  </div>
                  <h3 className="text-lg font-semibold text-foreground">Start a conversation</h3>
                  <p className="mt-2 text-sm text-muted-foreground max-w-sm mx-auto">
                    Select a conversation from the list to view messages, or use the "Talk to your AI" button to start a voice conversation immediately.
                  </p>
                  <button
                    type="button"
                    onClick={() => { setAiTalkOpen(true); setReloadKey((k) => k + 1) }}
                    className="mt-6 mx-auto flex items-center gap-2 rounded-2xl bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
                  >
                    <PhoneCall className="h-4 w-4" /> Talk to your AI
                  </button>
                </div>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between border-b border-border px-4 py-3 md:px-6">
              <div className="flex min-w-0 items-center gap-2">
                <button
                  onClick={() => setSelectedConv(null)}
                  className="text-muted-foreground hover:text-foreground lg:hidden"
                  aria-label="Back to conversations"
                >
                  <ArrowLeft className="h-5 w-5" />
                </button>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-foreground">
                    {selectedConvData?.title || 'Conversation'}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {selectedConvData?.status} &middot; Handled by: {selectedConvData?.handledBy || 'AI'}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  onClick={handleTakeover}
                  className="flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-secondary transition-colors md:px-3"
                >
                  <UserCheck className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">Takeover</span>
                </button>
                <button
                  onClick={handleResumeAi}
                  className="flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-secondary transition-colors md:px-3"
                >
                  <Bot className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">Resume AI</span>
                </button>
                <button
                  onClick={handleResolve}
                  className="flex items-center gap-1.5 rounded-lg bg-success/10 px-2.5 py-1.5 text-xs font-medium text-success hover:bg-success/20 transition-colors md:px-3"
                >
                  <CheckCircle className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">Resolve</span>
                </button>
              </div>
            </div>

            <div ref={messagesContainerRef} className="min-h-0 flex-1 overflow-y-auto p-4 space-y-4 md:p-6" aria-live="polite">
              {messagesLoading ? (
                <div className="flex justify-center py-8">
                  <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                </div>
              ) : messages.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">No messages yet</p>
              ) : (
                messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex gap-2 ${msg.senderType === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    {msg.senderType !== 'user' && msg.senderType !== 'system' && (
                      <div className="flex h-8 w-8 shrink-0 select-none items-center justify-center rounded-full bg-secondary text-xs font-semibold text-foreground uppercase border border-border">
                        {msg.senderType === 'agent' ? 'Ag' : 'AI'}
                      </div>
                    )}
                    <div
                      className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm shadow-sm ${
                        msg.senderType === 'user'
                          ? 'bg-primary text-primary-foreground rounded-br-none'
                          : msg.senderType === 'agent'
                            ? 'bg-primary text-primary-fg rounded-bl-none'
                            : msg.senderType === 'system'
                              ? 'bg-muted text-muted-foreground italic text-xs mx-auto text-center !max-w-[90%] rounded-lg px-2 py-1'
                              : 'bg-secondary text-foreground rounded-bl-none'
                      }`}
                    >
                      {msg.senderType !== 'system' && (
                        <p className="text-[10px] font-semibold mb-1 opacity-60 uppercase tracking-wider">
                          {msg.senderType === 'agent' ? 'Agent' :
                           msg.senderType === 'ai' ? 'AI Virtual Receptionist' : 'User (Test)'}
                        </p>
                      )}
                      <p>{msg.content}</p>
                      {msg.senderType === 'ai' && msg.metadata && (
                        <>
                          {(() => {
                            const m = msg.metadata!
                            const hasPanelData = Boolean(
                              m.intent || m.source || m.steps?.length ||
                              m.confidence !== undefined || m.department ||
                              m.lead || m.appointment
                            )
                            if (hasPanelData) {
                              return <AiOutputPanel metadata={m} />
                            }
                            if (m.sources?.length) {
                              return <SourcesList sources={m.sources} />
                            }
                            return null
                          })()}
                        </>
                      )}
                      <p className="mt-1 text-xs opacity-50">
                        {new Date(msg.createdAt).toLocaleTimeString()}
                      </p>
                    </div>
                  </div>
                ))
              )}
              {isThinking && (
                <div className="flex justify-start">
                  <div className="flex items-center gap-2 rounded-2xl bg-secondary px-4 py-3 rounded-bl-none">
                    <span className="text-xs font-medium text-muted-foreground">AI is thinking</span>
                    <span className="flex gap-1">
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground" style={{ animationDelay: '0ms' }} />
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground" style={{ animationDelay: '150ms' }} />
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground" style={{ animationDelay: '300ms' }} />
                    </span>
                  </div>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>

            <div className="border-t border-border p-4">
              <div className="flex items-center gap-2">
                <button
                  onClick={handleSuggestReply}
                  disabled={suggesting}
                  title="Draft a reply grounded in your published documents"
                  aria-label="AI suggest reply"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-50"
                >
                  {suggesting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                </button>
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage() } }}
                  placeholder="Type a reply..."
                  aria-label="Type a reply"
                  className="flex-1 rounded-xl border border-border bg-secondary px-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
                <button
                  onClick={sendMessage}
                  disabled={!input.trim()}
                  aria-label="Send reply"
                  className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-primary-foreground disabled:opacity-50"
                >
                  <Send className="h-4 w-4" />
                </button>
              </div>
            </div>
          </>
        )}
      </div>
      </>
      )}
    </div>
  )
}
