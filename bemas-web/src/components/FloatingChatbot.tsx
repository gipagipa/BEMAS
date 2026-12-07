import React, { useState, useEffect, useRef } from 'react';
import {
  MessageSquare,
  X,
  Send,
  RotateCcw,
  Sparkles,
  ChefHat,
  Bot,
  User as UserIcon,
  HelpCircle
} from 'lucide-react';
import { ChatMessage, User } from '../types';
import {
  sendAgentMessageDetailed,
  formatChatTime,
  INITIAL_CHAT_SUGGESTIONS
} from '../services/agentChat';

interface FloatingChatbotProps {
  currentUser?: User | null;
  defaultOpen?: boolean;
  onNavigateToRecipe?: () => void;
  onNavigateToMap?: () => void;
}

export function FloatingChatbot({
  currentUser,
  defaultOpen = false,
  onNavigateToRecipe,
  onNavigateToMap
}: FloatingChatbotProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [inputMessage, setInputMessage] = useState('');
  const [isThinking, setIsThinking] = useState(false);
  const [hasUnreadIndicator, setHasUnreadIndicator] = useState(false);
  const [chatStatusNotice, setChatStatusNotice] = useState<string | null>(null);
  const [lastReplySource, setLastReplySource] = useState<'gemini' | 'local' | null>(null);

  const chatSessionRef = useRef(0);
  const isThinkingRef = useRef(false);
  const msgSeqRef = useRef(0);
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;

  // Initial welcome message
  const createInitialMessage = (): ChatMessage => ({
    id: 'msg-welcome-0',
    sender: 'agent',
    text: `Halo ${currentUser ? currentUser.name : 'Sobat Dapur'}! 👋 Saya **Chef AI BEMAS**, asisten kuliner pribadi Anda.\n\nBingung mau masak apa dari bahan yang ada di kulkas? Mau tahu perbandingan masak vs beli, takaran bahan, tips dapur, atau nilai gizi hidangan? Tanyakan saja pada saya!`,
    timestamp: formatChatTime(),
    suggestions: INITIAL_CHAT_SUGGESTIONS
  });

  const [messages, setMessages] = useState<ChatMessage[]>(() => [createInitialMessage()]);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const prevUserIdRef = useRef<string | undefined>(currentUser?.id);
  const prevIsOpenRef = useRef<boolean>(isOpen);

  // Tutup panel chat dengan tombol Escape
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  // Reset conversation cleanly whenever the authenticated user changes (login/logout/switch)
  useEffect(() => {
    if (prevUserIdRef.current !== currentUser?.id) {
      prevUserIdRef.current = currentUser?.id;
      chatSessionRef.current += 1;
      isThinkingRef.current = false;
      setMessages([createInitialMessage()]);
      setInputMessage('');
      setIsThinking(false);
      setHasUnreadIndicator(false);
      setChatStatusNotice(null);
      setLastReplySource(null);
    }
  }, [currentUser?.id]);

  // Auto-scroll to bottom of conversation
  const scrollToBottom = () => {
    if (typeof messagesEndRef.current?.scrollIntoView === 'function') {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  };

  useEffect(() => {
    if (isOpen) {
      scrollToBottom();
      setHasUnreadIndicator(false);
    }
  }, [isOpen, messages, isThinking]);

  // Auto-focus input only when transitioning closed -> open on desktop
  useEffect(() => {
    const wasOpen = prevIsOpenRef.current;
    prevIsOpenRef.current = isOpen;

    if (!wasOpen && isOpen && typeof window !== 'undefined' && window.innerWidth >= 768) {
      const focusTimer = window.setTimeout(() => {
        inputRef.current?.focus();
      }, 150);
      return () => window.clearTimeout(focusTimer);
    }
  }, [isOpen]);

  // Handle sending a message
  const handleSendMessage = async (textToSend?: string) => {
    const text = (textToSend ?? inputMessage).trim();
    if (!text || isThinkingRef.current || isThinking) return;

    isThinkingRef.current = true;
    const activeSession = chatSessionRef.current;
    const userMsg: ChatMessage = {
      id: `msg-user-${Date.now()}-${++msgSeqRef.current}`,
      sender: 'user',
      text,
      timestamp: formatChatTime()
    };

    const historySnapshot = messages;
    setMessages(prev => [...prev, userMsg]);
    setInputMessage('');
    setIsThinking(true);

    try {
      const reply = await sendAgentMessageDetailed(text, historySnapshot);
      if (chatSessionRef.current !== activeSession) return;

      setLastReplySource(reply.source);
      setChatStatusNotice(reply.notice ?? null);
      const agentMsg: ChatMessage = {
        id: `msg-agent-${Date.now()}-${++msgSeqRef.current}`,
        sender: 'agent',
        text: reply.text,
        timestamp: formatChatTime()
      };
      setMessages(prev => [...prev, agentMsg]);
      if (!isOpenRef.current) {
        setHasUnreadIndicator(true);
      }
    } catch {
      if (chatSessionRef.current !== activeSession) return;

      const errorMsg: ChatMessage = {
        id: `msg-agent-err-${Date.now()}-${++msgSeqRef.current}`,
        sender: 'agent',
        text: 'Maaf, terjadi kendala saat memproses jawaban. Silakan coba kembali sesaat lagi.',
        timestamp: formatChatTime()
      };
      setMessages(prev => [...prev, errorMsg]);
      if (!isOpenRef.current) {
        setHasUnreadIndicator(true);
      }
    } finally {
      if (chatSessionRef.current === activeSession) {
        isThinkingRef.current = false;
        setIsThinking(false);
      }
    }
  };

  // Reset conversation
  const handleResetChat = () => {
    chatSessionRef.current += 1;
    isThinkingRef.current = false;
    setMessages([createInitialMessage()]);
    setInputMessage('');
    setIsThinking(false);
    setHasUnreadIndicator(false);
    setChatStatusNotice(null);
    setLastReplySource(null);
  };

  // Render inline markdown (**bold** and *italic*) cleanly per bubble theme
  const renderInlineMarkdown = (text: string, isAgent: boolean): React.ReactNode[] => {
    const tokenRegex = /(\*\*(?:[^*]|\*(?!\*))+?\*\*|\*(?!\s)(?:[^*\n])+?(?<!\s)\*)/g;
    const parts = text.split(tokenRegex);

    return parts.map((part, pIdx) => {
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        return (
          <strong
            key={pIdx}
            className={isAgent ? 'font-bold text-[#1C1613]' : 'font-bold text-white'}
          >
            {part.slice(2, -2)}
          </strong>
        );
      }
      if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
        return (
          <em
            key={pIdx}
            className={isAgent ? 'italic text-[#4A3F3A]' : 'italic text-white/95'}
          >
            {part.slice(1, -1)}
          </em>
        );
      }
      return part;
    });
  };

  // Render rich markdown blocks (headings, rules, bullets, numbered lists, paragraphs)
  const renderMessageContent = (content: string, isAgent: boolean) => {
    const rawLines = content.split('\n');
    const nodes: React.ReactNode[] = [];
    let lastWasBlank = false;

    rawLines.forEach((rawLine, idx) => {
      const trimmed = rawLine.trim();

      if (!trimmed) {
        if (!lastWasBlank && nodes.length > 0) {
          nodes.push(<div key={`gap-${idx}`} className="h-1" aria-hidden="true" />);
          lastWasBlank = true;
        }
        return;
      }
      lastWasBlank = false;

      // Horizontal rule (--- / *** / ___)
      if (/^(?:-{3,}|_{3,}|\*{3,})$/.test(trimmed)) {
        nodes.push(
          <hr
            key={`hr-${idx}`}
            className={isAgent ? 'my-1.5 border-[#EAE0D5]' : 'my-1.5 border-white/25'}
          />
        );
        return;
      }

      // Headings (### / ## / #)
      const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const headingText = headingMatch[2];
        const sizeClass = level === 3 ? 'text-[12.5px]' : 'text-[13.5px]';
        nodes.push(
          <h4
            key={`h-${idx}`}
            className={`font-extrabold ${sizeClass} leading-snug pt-0.5 ${
              isAgent ? 'text-[#1C1613]' : 'text-white'
            }`}
          >
            {renderInlineMarkdown(headingText, isAgent)}
          </h4>
        );
        return;
      }

      const isIndented = rawLine.search(/\S/) >= 2;

      // Bullet items (•, -, *)
      const bulletMatch = trimmed.match(/^(?:•\s*|[-*]\s+)(.+)$/);
      if (bulletMatch) {
        nodes.push(
          <div
            key={`ul-${idx}`}
            className={`flex items-start gap-2 ${isIndented ? 'pl-3.5' : 'pl-0.5'}`}
          >
            <span
              aria-hidden="true"
              className={`shrink-0 mt-[1px] font-bold ${
                isAgent ? 'text-[#D9461E]' : 'text-white/90'
              }`}
            >
              •
            </span>
            <span className="flex-1 leading-relaxed">
              {renderInlineMarkdown(bulletMatch[1], isAgent)}
            </span>
          </div>
        );
        return;
      }

      // Numbered list items (1., 2., 3., 4., ...)
      const numberedMatch = trimmed.match(/^(\d+\.)\s+(.+)$/);
      if (numberedMatch) {
        nodes.push(
          <div
            key={`ol-${idx}`}
            className={`flex items-start gap-1.5 ${isIndented ? 'pl-3.5' : 'pl-0.5'}`}
          >
            <span
              className={`shrink-0 font-bold ${isAgent ? 'text-[#D9461E]' : 'text-white'}`}
            >
              {numberedMatch[1]}
            </span>
            <span className="flex-1 leading-relaxed">
              {renderInlineMarkdown(numberedMatch[2], isAgent)}
            </span>
          </div>
        );
        return;
      }

      // Standard paragraph line
      nodes.push(
        <p key={`p-${idx}`} className="leading-relaxed">
          {renderInlineMarkdown(trimmed, isAgent)}
        </p>
      );
    });

    return nodes;
  };

  return (
    <>
      {/* 1. FLOATING ACTION BUTTON (FAB) */}
      <div
        className={`fixed bottom-20 md:bottom-6 right-4 sm:right-6 z-50 items-center gap-2 ${
          isOpen ? 'hidden md:flex' : 'flex'
        }`}
        role="region"
        aria-label="Tombol Chat Asisten AI"
      >
        {!isOpen && (
          <button
            type="button"
            onClick={() => setIsOpen(true)}
            className="hidden sm:flex items-center gap-1.5 px-3.5 py-2 bg-white text-[#1C1613] text-xs font-semibold rounded-full shadow-lg border border-[#EAE0D5] cursor-pointer hover:border-[#D9461E] hover:text-[#D9461E] transition-all transform hover:scale-105 active:scale-95"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#D9461E]" />
            <span>Tanya Chef AI</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setIsOpen(prev => !prev)}
          className={`relative group p-3.5 sm:p-4 rounded-full shadow-2xl transition-all duration-300 transform active:scale-95 flex items-center justify-center focus:outline-none focus:ring-4 focus:ring-[#D64018]/30 cursor-pointer ${
            isOpen
              ? 'bg-[#1B1411] text-white hover:bg-[#322724] rotate-90'
              : 'bg-[#1B1411] text-white hover:bg-[#D64018] hover:scale-105'
          }`}
          aria-label={isOpen ? 'Tutup Jendela Chat' : 'Buka Chat Asisten BEMAS'}
          title={isOpen ? 'Tutup Chat' : 'Buka Chat dengan Chef AI BEMAS'}
        >
          {isOpen ? (
            <X className="w-6 h-6 transition-transform" />
          ) : (
            <>
              <MessageSquare className="w-6 h-6" />
              {hasUnreadIndicator && (
                <span className="absolute -top-1 -right-1 flex h-3.5 w-3.5">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-emerald-500 border-2 border-white"></span>
                </span>
              )}
            </>
          )}
        </button>
      </div>

      {/* 2. DEDICATED CHAT OVERLAY WINDOW */}
      {isOpen && (
        <section
          aria-label="Jendela Chat Asisten AI BEMAS"
          className="fixed bottom-20 md:bottom-24 inset-x-3 sm:inset-x-auto sm:right-6 z-50 sm:w-[410px] h-[min(540px,calc(100dvh-7.5rem))] flex flex-col bg-white rounded-2xl shadow-2xl border border-[#EAE0D5] overflow-hidden animate-bemas-pop"
          style={{ willChange: 'transform, opacity' }}
        >
          {/* HEADER JENDELA CHAT */}
          <header className="px-3.5 sm:px-4 py-3.5 bg-[#FAF6F0] border-b border-[#EAE0D5] flex items-center justify-between gap-2 select-none flex-shrink-0">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <div className="relative flex-shrink-0">
                <div className="w-10 h-10 rounded-full bg-gradient-to-tr from-[#D9461E] to-[#F2744B] flex items-center justify-center text-white shadow-md">
                  <ChefHat className="w-5 h-5" />
                </div>
                <span
                  className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-500 border-2 border-white shadow-xs"
                  title="Chef AI sedang online"
                />
              </div>
              <div className="min-w-0">
                <h3 className="font-extrabold text-[#1C1613] text-sm truncate flex items-center gap-1.5">
                  Chef AI BEMAS
                  <span className="px-1.5 py-0.5 bg-[#FDF0EB] border border-[#F5C6B8] text-[#D9461E] text-[10px] font-bold rounded-md shrink-0">
                    Agen
                  </span>
                </h3>
                <p className="text-[10.5px] sm:text-[11px] leading-tight text-[#6B5E57] flex items-center gap-1">
                  <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0"></span>
                  <span>Asisten Kuliner Pribadi • Siap Membantu</span>
                </p>
              </div>
            </div>

            {/* Tombol Aksi Header */}
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleResetChat}
                className="p-1.5 text-[#6B5E57] hover:text-[#1C1613] hover:bg-white rounded-lg transition-colors cursor-pointer"
                title="Mulai Ulang Obrolan"
                aria-label="Mulai Ulang Obrolan"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="p-1.5 text-[#6B5E57] hover:text-[#D9461E] hover:bg-white rounded-lg transition-colors flex items-center gap-1 text-xs font-semibold cursor-pointer"
                title="Tutup Chat"
                aria-label="Tutup Chat"
              >
                <X className="w-4 h-4" />
                <span className="hidden sm:inline">Tutup</span>
              </button>
            </div>
          </header>

          {/* AREA PERCAKAPAN (CONVERSATION STREAM) */}
          <div
            className="flex-1 overflow-y-auto p-4 space-y-3.5 bg-gradient-to-b from-[#FAF6F0]/60 via-white to-[#FAF6F0]/50 text-xs leading-relaxed"
            role="log"
            aria-live="polite"
          >
            {messages.map((msg, index) => {
              const isAgent = msg.sender === 'agent';
              return (
                <div
                  key={msg.id || index}
                  className={`flex flex-col ${isAgent ? 'items-start' : 'items-end'}`}
                >
                  <div
                    className={`flex items-end gap-2 max-w-[88%] ${
                      isAgent ? 'flex-row' : 'flex-row-reverse'
                    }`}
                  >
                    {/* Avatar Bubble */}
                    <div className="flex-shrink-0 mb-1">
                      {isAgent ? (
                        <div className="w-7 h-7 rounded-full bg-[#D9461E] text-white flex items-center justify-center text-[10px] shadow-xs">
                          <Bot className="w-4 h-4" />
                        </div>
                      ) : (
                        <div className="w-7 h-7 rounded-full bg-[#1C1613] text-white flex items-center justify-center text-[10px] shadow-xs">
                          <UserIcon className="w-3.5 h-3.5" />
                        </div>
                      )}
                    </div>

                    {/* Chat Bubble Body */}
                    <div
                      className={`rounded-2xl p-3.5 shadow-xs transition-all ${
                        isAgent
                          ? 'bg-white border border-[#EAE0D5] text-[#1C1613] rounded-bl-xs'
                          : 'bg-[#D9461E] text-white rounded-br-xs shadow-md'
                      }`}
                    >
                      <div className="break-words space-y-1">
                        {renderMessageContent(msg.text, isAgent)}
                      </div>

                      {/* Saran Cepat jika ada di pesan awal */}
                      {isAgent && msg.suggestions && msg.suggestions.length > 0 && (
                        <div className="mt-3 pt-2.5 border-t border-[#EAE0D5] space-y-1.5">
                          <p className="text-[10px] font-bold text-[#6B5E57] uppercase tracking-wider flex items-center gap-1">
                            <Sparkles className="w-3 h-3 text-[#D9461E]" /> Saran Pertanyaan Cepat:
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {msg.suggestions.map((sug, sIdx) => (
                              <button
                                key={sIdx}
                                type="button"
                                disabled={isThinking}
                                onClick={() => handleSendMessage(sug)}
                                className="text-left text-[11px] font-medium px-2.5 py-1 bg-[#FDF0EB] hover:bg-[#FAE2D8] text-[#B83714] rounded-lg border border-[#F5C6B8] transition-colors active:scale-95 disabled:opacity-50 cursor-pointer"
                              >
                                {sug}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Timestamp */}
                      <div
                        className={`text-[10px] mt-1.5 flex items-center justify-end ${
                          isAgent ? 'text-[#6B5E57]' : 'text-white/90'
                        }`}
                      >
                        {msg.timestamp}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Bouncing Typing Indicator */}
            {isThinking && (
              <div className="flex items-end gap-2 max-w-[85%]">
                <div className="w-7 h-7 rounded-full bg-[#D9461E] text-white flex items-center justify-center text-[10px] flex-shrink-0">
                  <Bot className="w-4 h-4" />
                </div>
                <div className="bg-white border border-[#EAE0D5] rounded-2xl rounded-bl-xs px-4 py-3 shadow-xs flex items-center gap-1.5">
                  <div className="w-2 h-2 rounded-full bg-[#D9461E] animate-bounce [animation-delay:-0.3s]"></div>
                  <div className="w-2 h-2 rounded-full bg-[#D9461E] animate-bounce [animation-delay:-0.15s]"></div>
                  <div className="w-2 h-2 rounded-full bg-[#D9461E] animate-bounce"></div>
                  <span className="text-[11px] text-[#6B5E57] ml-2">
                    Chef AI sedang meracik jawaban...
                  </span>
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {chatStatusNotice && (
            <div
              role="status"
              className="px-3.5 py-2 bg-[#FAF6F0] border-t border-[#EAE0D5] text-[10px] text-[#6B5E57] flex items-center justify-between gap-2"
            >
              <span className="leading-snug">{chatStatusNotice}</span>
              <span
                className={`px-2 py-0.5 rounded-full font-bold shrink-0 border ${
                  lastReplySource === 'gemini'
                    ? 'bg-[#EAF4EE] text-[#1B5E43] border-[#CFE3D6]'
                    : 'bg-white text-[#6B5E57] border-[#EAE0D5]'
                }`}
              >
                {lastReplySource === 'gemini' ? 'Live Gemini' : 'Engine Lokal'}
              </span>
            </div>
          )}

          {/* AREA INPUT (Terletak di bagian paling bawah) */}
          <footer className="p-3 bg-white border-t border-[#EAE0D5] flex-shrink-0">
            <form
              onSubmit={e => {
                e.preventDefault();
                handleSendMessage();
              }}
              className="flex items-center gap-2"
            >
              <input
                ref={inputRef}
                type="text"
                value={inputMessage}
                onChange={e => setInputMessage(e.target.value)}
                placeholder="Tanyakan resep, bahan, gizi, atau tips koki..."
                disabled={isThinking}
                className="flex-1 text-xs px-3.5 py-2.5 rounded-xl border border-[#EAE0D5] focus:outline-none focus:border-[#D9461E] focus:ring-2 focus:ring-[#D9461E]/20 bg-[#FAF6F0] text-[#1C1613] placeholder:text-[#6B5E57]/75 disabled:opacity-60 transition-all"
                aria-label="Ketik pesan untuk Chef AI"
              />
              <button
                type="submit"
                disabled={!inputMessage.trim() || isThinking}
                className="px-3.5 py-2.5 bg-[#D9461E] hover:bg-[#C03A16] text-white rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 shadow-md hover:shadow-lg transition-all active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed flex-shrink-0 cursor-pointer"
                aria-label="Kirim Pesan"
              >
                <Send className="w-3.5 h-3.5" />
                <span className="font-semibold">Kirim</span>
              </button>
            </form>

            <div className="mt-2 flex items-center justify-between text-[10px] text-[#6B5E57] px-1">
              <span className="flex items-center gap-1">
                <HelpCircle className="w-3 h-3 text-[#D9461E]" /> Tekan{' '}
                <kbd className="px-1 py-0.5 bg-[#FAF6F0] rounded border border-[#EAE0D5] text-[#1C1613] font-mono text-[9px]">
                  Enter
                </kbd>{' '}
                untuk mengirim
              </span>
              {(onNavigateToRecipe || onNavigateToMap) && (
                <div className="flex items-center gap-2 font-medium">
                  {onNavigateToRecipe && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsOpen(false);
                        onNavigateToRecipe();
                      }}
                      className="hover:text-[#D9461E] underline cursor-pointer"
                    >
                      Buka Resep AI
                    </button>
                  )}
                  {onNavigateToMap && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsOpen(false);
                        onNavigateToMap();
                      }}
                      className="hover:text-[#D9461E] underline cursor-pointer"
                    >
                      Buka Kuliner
                    </button>
                  )}
                </div>
              )}
            </div>
          </footer>
        </section>
      )}
    </>
  );
}

export default FloatingChatbot;
