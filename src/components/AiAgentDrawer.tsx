import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  ImagePlus,
  Loader2,
  MessageSquarePlus,
  Send,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import type { PanelProject } from '../types/panel.ts';

interface ChatImageAttachment {
  id: string;
  name: string;
  dataUrl: string;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  images?: ChatImageAttachment[];
  changeLog?: string[];
  beforeProject?: PanelProject;
  appliedProject?: PanelProject;
  reverted?: boolean;
  error?: boolean;
}

interface AiChatSession {
  id: string;
  title: string;
  createdAt: number;
  messages: ChatMessage[];
}

interface WorkspaceChatState {
  sessions: AiChatSession[];
  activeSessionId: string;
}

interface AiAgentDrawerProps {
  open: boolean;
  projectSessionKey: string;
  aiConfigured: boolean;
  aiModel?: string;
  currentProject: PanelProject;
  canUndo: boolean;
  undoCount: number;
  onUndo: () => void;
  onUndoSteps: (steps: number) => boolean;
  onClose: () => void;
  onApplyProject: (nextProject: PanelProject, summaryBanner: string) => void;
}

const WELCOME_MESSAGE: ChatMessage = {
  id: 'ai-welcome',
  role: 'assistant',
  content:
    'Halo! Saya AI Engineer Panel Studio. Saya bisa membantu menambah komponen/modul, merouting ulang kabel, menyusun ulang ducting 3.5cm, atau mengubah jumlah DIN rail dan ukuran panel.',
};

function createSession(index: number): AiChatSession {
  return {
    id: `chat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: `Chat ${index}`,
    createdAt: Date.now(),
    messages: [{ ...WELCOME_MESSAGE }],
  };
}

function createInitialWorkspace(): WorkspaceChatState {
  const first = createSession(1);
  return {
    sessions: [first],
    activeSessionId: first.id,
  };
}

const QUICK_PROMPTS = [
  'Tambahkan 4 MCB 1P Schneider Acti9 dan 2 Contactor 1P CHINT NCH8 lalu auto-wire',
  'Reroute ulang semua kabel & susun ulang ducting 3.5cm agar rapi',
  'Ubah ukuran panel menjadi 3 DIN rail × 24 modul dan susun ulang komponen',
  'Tambahkan 1 Power Meter 3P iEM3255 dan 1 Modbus Gateway MOXA MB3170',
];

const MAX_IMAGES_PER_PROMPT = 4;

async function readAndCompressImageFile(file: File): Promise<ChatImageAttachment> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Gagal membaca file gambar'));
    };
    reader.onerror = () => reject(new Error('Gagal membaca file gambar'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Format gambar tidak valid'));
    image.src = rawDataUrl;
  });

  const maxDim = 1600;
  let targetW = img.naturalWidth || img.width;
  let targetH = img.naturalHeight || img.height;
  if (targetW > maxDim || targetH > maxDim) {
    const ratio = Math.min(maxDim / targetW, maxDim / targetH);
    targetW = Math.max(1, Math.round(targetW * ratio));
    targetH = Math.max(1, Math.round(targetH * ratio));
  }

  // Keep small PNG/WebP schematics intact if already compact
  if (
    targetW === (img.naturalWidth || img.width) &&
    targetH === (img.naturalHeight || img.height) &&
    rawDataUrl.length <= 450_000 &&
    /^data:image\/(png|jpeg|webp|gif);base64,/.test(rawDataUrl)
  ) {
    return {
      id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: file.name || 'reference.png',
      dataUrl: rawDataUrl,
    };
  }

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return {
      id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: file.name || 'reference.jpg',
      dataUrl: rawDataUrl,
    };
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(img, 0, 0, targetW, targetH);

  const compressedUrl = canvas.toDataURL('image/jpeg', 0.88);
  return {
    id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: file.name || 'reference.jpg',
    dataUrl: compressedUrl,
  };
}

export const AiAgentDrawer: React.FC<AiAgentDrawerProps> = ({
  open,
  projectSessionKey,
  aiConfigured,
  aiModel,
  currentProject,
  canUndo,
  undoCount,
  onUndo,
  onUndoSteps,
  onClose,
  onApplyProject,
}) => {
  const [input, setInput] = useState('');
  const [pendingImages, setPendingImages] = useState<ChatImageAttachment[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [previewImage, setPreviewImage] = useState<ChatImageAttachment | null>(null);
  const [dismissedRefMsgBySession, setDismissedRefMsgBySession] = useState<Record<string, string>>({});
  const [loadingSessionKey, setLoadingSessionKey] = useState<string | null>(null);
  const [workspaces, setWorkspaces] = useState<Record<string, WorkspaceChatState>>(() => ({
    [projectSessionKey]: createInitialWorkspace(),
  }));

  const currentProjectKeyRef = useRef(projectSessionKey);
  currentProjectKeyRef.current = projectSessionKey;
  const listRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setWorkspaces((prev) => {
      if (prev[projectSessionKey]) return prev;
      return {
        ...prev,
        [projectSessionKey]: createInitialWorkspace(),
      };
    });
    setInput('');
    setPendingImages([]);
    setAttachError(null);
  }, [projectSessionKey]);

  const currentWorkspace = workspaces[projectSessionKey] ?? createInitialWorkspace();
  const activeSession =
    currentWorkspace.sessions.find((s) => s.id === currentWorkspace.activeSessionId) ??
    currentWorkspace.sessions[0];
  const activeCompositeKey = `${projectSessionKey}::${activeSession.id}`;
  const isCurrentSessionLoading = loadingSessionKey === activeCompositeKey;

  const latestRefMessage = [...activeSession.messages]
    .reverse()
    .find((m) => m.role === 'user' && m.images && m.images.length > 0);
  const activeSessionRefImages =
    latestRefMessage &&
    dismissedRefMsgBySession[activeCompositeKey] !== latestRefMessage.id
      ? latestRefMessage.images ?? []
      : [];

  useEffect(() => {
    if (!open) return;
    setTimeout(() => {
      listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'auto' });
    }, 20);
  }, [open, projectSessionKey, activeSession.id]);

  if (!open) return null;

  const handleAttachFiles = async (files: FileList | File[]) => {
    setAttachError(null);
    const list = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (list.length === 0) {
      setAttachError('Pilih file gambar (PNG, JPG, WebP).');
      return;
    }
    const remaining = MAX_IMAGES_PER_PROMPT - pendingImages.length;
    if (remaining <= 0) {
      setAttachError(`Maksimal ${MAX_IMAGES_PER_PROMPT} gambar rujukan per pesan.`);
      return;
    }
    const slice = list.slice(0, remaining);
    if (list.length > remaining) {
      setAttachError(`Maksimal ${MAX_IMAGES_PER_PROMPT} gambar rujukan per pesan.`);
    }
    try {
      const processed = await Promise.all(slice.map((f) => readAndCompressImageFile(f)));
      setPendingImages((prev) => [...prev, ...processed].slice(0, MAX_IMAGES_PER_PROMPT));
    } catch (err) {
      setAttachError(err instanceof Error ? err.message : 'Gagal memproses gambar.');
    }
  };

  const handleCreateNewSession = () => {
    setWorkspaces((prev) => {
      const ws = prev[projectSessionKey] ?? createInitialWorkspace();
      const nextNum = ws.sessions.length + 1;
      const fresh = createSession(nextNum);
      return {
        ...prev,
        [projectSessionKey]: {
          sessions: [...ws.sessions, fresh],
          activeSessionId: fresh.id,
        },
      };
    });
    setInput('');
  };

  const handleSelectSession = (sessionId: string) => {
    setWorkspaces((prev) => {
      const ws = prev[projectSessionKey];
      if (!ws || ws.activeSessionId === sessionId) return prev;
      return {
        ...prev,
        [projectSessionKey]: {
          ...ws,
          activeSessionId: sessionId,
        },
      };
    });
  };

  const handleDeleteSession = (sessionId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setWorkspaces((prev) => {
      const ws = prev[projectSessionKey];
      if (!ws || ws.sessions.length <= 1) return prev;
      const filtered = ws.sessions.filter((s) => s.id !== sessionId);
      const nextActive =
        ws.activeSessionId === sessionId
          ? filtered[Math.max(0, filtered.length - 1)].id
          : ws.activeSessionId;
      return {
        ...prev,
        [projectSessionKey]: {
          sessions: filtered,
          activeSessionId: nextActive,
        },
      };
    });
  };

  const appendMessageToSession = (
    targetWsKey: string,
    targetSessId: string,
    msg: ChatMessage,
    firstPromptTitle?: string
  ) => {
    setWorkspaces((prev) => {
      const ws = prev[targetWsKey];
      if (!ws) return prev;
      return {
        ...prev,
        [targetWsKey]: {
          ...ws,
          sessions: ws.sessions.map((s) => {
            if (s.id !== targetSessId) return s;
            const nextTitle =
              firstPromptTitle && /^Chat \d+$/.test(s.title)
                ? firstPromptTitle.length > 22
                  ? `${firstPromptTitle.slice(0, 22).trim()}…`
                  : firstPromptTitle
                : s.title;
            return {
              ...s,
              title: nextTitle,
              messages: [...s.messages, msg],
            };
          }),
        },
      };
    });
  };

  const setMessageRevertedState = (
    targetWsKey: string,
    targetSessId: string,
    messageId: string,
    reverted: boolean
  ) => {
    setWorkspaces((prev) => {
      const ws = prev[targetWsKey];
      if (!ws) return prev;
      return {
        ...prev,
        [targetWsKey]: {
          ...ws,
          sessions: ws.sessions.map((s) =>
            s.id !== targetSessId
              ? s
              : {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === messageId ? { ...m, reverted } : m
                  ),
                }
          ),
        },
      };
    });
  };

  const handleToggleRevertMessage = (msg: ChatMessage) => {
    if (!msg.beforeProject) return;
    if (!msg.reverted) {
      onApplyProject(
        JSON.parse(JSON.stringify(msg.beforeProject)) as PanelProject,
        'Reverted AI panel changes'
      );
      setMessageRevertedState(projectSessionKey, activeSession.id, msg.id, true);
    } else if (msg.appliedProject) {
      onApplyProject(
        JSON.parse(JSON.stringify(msg.appliedProject)) as PanelProject,
        'Reapplied AI panel changes'
      );
      setMessageRevertedState(projectSessionKey, activeSession.id, msg.id, false);
    }
  };

  const sendPrompt = async (text: string, imagesOverride?: ChatImageAttachment[]) => {
    const attached = imagesOverride ?? pendingImages;
    const rawPrompt = text.trim();
    if ((!rawPrompt && attached.length === 0) || loadingSessionKey !== null) return;

    const prompt =
      rawPrompt ||
      'Analisis gambar referensi panel atau diagram kelistrikan ini, lalu susun atau perbarui desain panel agar sesuai dengan gambar rujukan.';

    const targetWsKey = projectSessionKey;
    const targetSessId = activeSession.id;
    const targetCompositeKey = `${targetWsKey}::${targetSessId}`;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: prompt,
      images: attached.length > 0 ? attached : undefined,
    };

    const nextMessages = [...activeSession.messages, userMsg];
    const titleHint = rawPrompt || (attached[0]?.name ? `Ref: ${attached[0].name}` : 'Referensi Gambar');
    appendMessageToSession(targetWsKey, targetSessId, userMsg, titleHint);
    setInput('');
    if (!imagesOverride) {
      setPendingImages([]);
      setAttachError(null);
    }
    setLoadingSessionKey(targetCompositeKey);

    setTimeout(() => {
      listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
    }, 30);

    try {
      const historyPayload = nextMessages
        .slice(0, -1)
        .filter((m) => !m.error && m.id !== 'ai-welcome')
        .slice(-8)
        .map((m) => ({
          role: m.role,
          content:
            m.images && m.images.length > 0
              ? `[Melampirkan ${m.images.length} gambar rujukan]\n${m.content}`
              : m.content,
        }));

      const fallbackRefImages =
        attached.length === 0 && activeSessionRefImages.length > 0
          ? activeSessionRefImages.map((img) => ({ name: img.name, dataUrl: img.dataUrl }))
          : [];

      const snapshotBeforeTurn = JSON.parse(JSON.stringify(currentProject)) as PanelProject;

      const res = await fetch('/api/ai-agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          images: attached.map((img) => ({ name: img.name, dataUrl: img.dataUrl })),
          referenceImages: fallbackRefImages,
          history: historyPayload,
          undoAvailableCount: undoCount,
          project: currentProject,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        appendMessageToSession(targetWsKey, targetSessId, {
          id: `e-${Date.now()}`,
          role: 'assistant',
          content: data.error || 'Gagal memproses permintaan AI.',
          error: true,
        });
      } else {
        const changeLog: string[] = Array.isArray(data.changeLog) ? data.changeLog : [];
        const undoSteps = typeof data.undoSteps === 'number' ? data.undoSteps : 0;
        let appliedTurnProject: PanelProject | undefined;
        let beforeTurnProject: PanelProject | undefined;

        if (undoSteps > 0 && currentProjectKeyRef.current === targetWsKey) {
          onUndoSteps(undoSteps);
        } else if (
          changeLog.length > 0 &&
          data.project &&
          currentProjectKeyRef.current === targetWsKey
        ) {
          beforeTurnProject = snapshotBeforeTurn;
          appliedTurnProject = JSON.parse(JSON.stringify(data.project)) as PanelProject;
          onApplyProject(data.project as PanelProject, changeLog[0]);
        }

        appendMessageToSession(targetWsKey, targetSessId, {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: data.reply || 'Selesai diproses.',
          changeLog,
          beforeProject: beforeTurnProject,
          appliedProject: appliedTurnProject,
          reverted: false,
        });
      }
    } catch {
      appendMessageToSession(targetWsKey, targetSessId, {
        id: `e-${Date.now()}`,
        role: 'assistant',
        content: 'Koneksi ke server AI terputus. Periksa jaringan atau konfigurasi server.',
        error: true,
      });
    } finally {
      setLoadingSessionKey((cur) => (cur === targetCompositeKey ? null : cur));
      setTimeout(() => {
        listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
      }, 40);
    }
  };

  return (
    <aside
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
          setIsDraggingFile(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setIsDraggingFile(false);
        }
      }}
      onDrop={(e) => {
        if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
          e.preventDefault();
          setIsDraggingFile(false);
          void handleAttachFiles(e.dataTransfer.files);
        }
      }}
      className={`fixed inset-y-12 right-0 w-full sm:w-[375px] bg-[#F7FAFE] dark:bg-[#0F1623] border-l shadow-2xl z-40 flex flex-col transition-colors ${
        isDraggingFile
          ? 'border-indigo-500 ring-2 ring-indigo-400/50'
          : 'border-[#D4DFED] dark:border-slate-800'
      }`}
    >
      {/* Header */}
      <div className="px-3.5 py-2.5 bg-white dark:bg-[#131C2E] border-b border-[#DFE7F2] dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-7 h-7 rounded-lg bg-indigo-500/10 dark:bg-blue-500/20 border border-indigo-300/60 dark:border-blue-500/40 flex items-center justify-center text-indigo-600 dark:text-blue-400 shrink-0">
            <Bot className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <div className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
              AI Panel Agent
            </div>
            <div className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate font-mono-tabular">
              {aiConfigured ? `Model: ${aiModel}` : 'Set AI_BASE_URL, AI_SECRET, AI_MODEL'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={handleCreateNewSession}
            className="px-2 py-1 rounded text-[11px] font-semibold bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 dark:bg-blue-950/60 dark:hover:bg-blue-900/70 dark:border-blue-800 dark:text-blue-200 flex items-center gap-1 whitespace-nowrap transition-colors"
            title="Buat sesi chat baru pada project ini"
          >
            <MessageSquarePlus className="w-3 h-3" />
            <span>New Chat</span>
          </button>
          {canUndo && (
            <button
              type="button"
              onClick={onUndo}
              className="px-2 py-1 rounded text-[11px] font-medium bg-[#EDF2FA] hover:bg-[#DFE7F5] text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 flex items-center gap-1 whitespace-nowrap"
              title={`Undo last change (${undoCount} in history)`}
            >
              <Undo2 className="w-3 h-3" />
              Undo{undoCount > 1 ? ` (${undoCount})` : ''}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded text-slate-500 hover:text-slate-800 hover:bg-[#EDF2FA] dark:text-slate-400 dark:hover:text-white dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Multi-session Switcher Strip within Current Project */}
      <div className="px-3 py-1.5 bg-[#F1F5FB] dark:bg-[#0C121F] border-b border-[#DFE7F2] dark:border-slate-800/90 flex items-center gap-1.5 overflow-x-auto dark-scroll shrink-0">
        {currentWorkspace.sessions.map((sess) => {
          const isActive = sess.id === activeSession.id;
          return (
            <div
              key={sess.id}
              onClick={() => handleSelectSession(sess.id)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleSelectSession(sess.id);
                }
              }}
              className={`group flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium border cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                isActive
                  ? 'bg-white border-indigo-300 text-indigo-700 shadow-xs dark:bg-[#172135] dark:border-blue-500/60 dark:text-blue-300'
                  : 'bg-[#E7EEF8]/70 border-transparent text-slate-600 hover:bg-white hover:border-[#D4DFED] dark:bg-slate-800/50 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200'
              }`}
              title={`${sess.title} · ${currentProject.name}`}
            >
              <span className="max-w-[130px] truncate">{sess.title}</span>
              {currentWorkspace.sessions.length > 1 && (
                <button
                  type="button"
                  onClick={(e) => handleDeleteSession(sess.id, e)}
                  className="p-0.5 rounded opacity-60 hover:opacity-100 hover:bg-slate-200/70 dark:hover:bg-slate-700"
                  title="Tutup sesi chat"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Config Notice if env vars are unset */}
      {!aiConfigured && (
        <div className="mx-3 mt-3 p-2.5 rounded-lg bg-[#FEF5E2] border border-[#F3D79B] dark:bg-amber-950/50 dark:border-amber-500/40 text-[11px] text-amber-900 dark:text-amber-200 flex items-start gap-2">
          <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
          <div>
            Konfigurasikan <code className="font-mono-tabular font-semibold">AI_BASE_URL</code>,{' '}
            <code className="font-mono-tabular font-semibold">AI_SECRET</code>, dan{' '}
            <code className="font-mono-tabular font-semibold">AI_MODEL</code> di environment Secrets untuk mengaktifkan AI Agent.
          </div>
        </div>
      )}

      {/* Messages */}
      <div ref={listRef} className="flex-1 overflow-y-auto dark-scroll p-3.5 space-y-3">
        {activeSession.messages.map((m) => (
          <div
            key={m.id}
            className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
          >
            <div
              className={`max-w-[90%] rounded-xl px-3 py-2 text-xs leading-relaxed ${
                m.role === 'user'
                  ? 'bg-indigo-500 text-white dark:bg-blue-600'
                  : m.error
                  ? 'bg-[#FDECEC] border border-[#F5B7B7] text-rose-800 dark:bg-red-950/60 dark:border-red-500/40 dark:text-red-200'
                  : 'bg-white border border-[#D4DFED] text-slate-700 dark:bg-[#141D30] dark:border-slate-800 dark:text-slate-200'
              }`}
            >
              {m.images && m.images.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {m.images.map((img) => (
                    <button
                      key={img.id}
                      type="button"
                      onClick={() => setPreviewImage(img)}
                      className="group relative rounded-lg overflow-hidden border border-white/30 bg-black/15 hover:opacity-95 transition-opacity"
                      title={img.name}
                    >
                      <img
                        src={img.dataUrl}
                        alt={img.name}
                        className="w-20 h-16 object-cover block"
                      />
                    </button>
                  ))}
                </div>
              )}
              <div>{m.content}</div>
              {m.changeLog && m.changeLog.length > 0 && (
                <div className="mt-2 pt-2 border-t border-[#E6EDF7] dark:border-slate-700/80 space-y-1">
                  {m.changeLog.map((log, i) => (
                    <div
                      key={i}
                      className={`flex items-center gap-1.5 text-[11px] font-medium ${
                        m.reverted
                          ? 'text-slate-400 line-through dark:text-slate-500'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                      <span>{log}</span>
                    </div>
                  ))}
                  {m.beforeProject && (
                    <div className="pt-1 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleToggleRevertMessage(m)}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10.5px] font-semibold border transition-colors ${
                          m.reverted
                            ? 'bg-indigo-50 hover:bg-indigo-100 border-indigo-200 text-indigo-700 dark:bg-blue-950/60 dark:hover:bg-blue-900/60 dark:border-blue-800 dark:text-blue-300'
                            : 'bg-[#F4F7FC] hover:bg-[#E7EEF9] border-[#D4DFED] text-slate-600 dark:bg-slate-800/80 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-slate-300'
                        }`}
                        title={
                          m.reverted
                            ? 'Terapkan ulang perubahan AI ini'
                            : 'Batalkan perubahan AI ini dan kembalikan panel ke kondisi sebelumnya'
                        }
                      >
                        <Undo2 className="w-2.5 h-2.5" />
                        <span>{m.reverted ? 'Reapply change' : 'Undo change'}</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        ))}

        {isCurrentSessionLoading && (
          <div className="flex items-center gap-2 text-xs text-indigo-600 dark:text-blue-400 px-1">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>Menganalisis gambar &amp; topologi panel...</span>
          </div>
        )}
      </div>

      {/* Quick Prompts */}
      <div className="px-3 pb-2 flex flex-wrap gap-1.5 border-t border-[#E6EDF7] dark:border-slate-800/70 pt-2.5">
        {QUICK_PROMPTS.map((qp) => (
          <button
            key={qp}
            type="button"
            disabled={loadingSessionKey !== null}
            onClick={() => sendPrompt(qp, [])}
            className="text-left px-2 py-1 rounded-md bg-white hover:bg-[#EBF0FF] border border-[#D4DFED] hover:border-indigo-300 disabled:opacity-50 dark:bg-[#141D30] dark:hover:bg-[#19253E] dark:border-slate-800 text-[10.5px] text-slate-600 dark:text-slate-300 transition-colors flex items-center gap-1"
          >
            <Sparkles className="w-2.5 h-2.5 text-indigo-500 shrink-0" />
            <span className="line-clamp-1">{qp}</span>
          </button>
        ))}
      </div>

      {/* Active Session Reference Image Notice (retained for follow-up turns) */}
      {pendingImages.length === 0 && activeSessionRefImages.length > 0 && latestRefMessage && (
        <div className="px-3 py-1.5 bg-[#EEF3FC] dark:bg-[#101829] border-t border-[#DFE7F2] dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <img
              src={activeSessionRefImages[0].dataUrl}
              alt={activeSessionRefImages[0].name}
              className="w-7 h-7 rounded object-cover border border-[#C7D6EA] dark:border-slate-700 shrink-0"
            />
            <span className="text-[10.5px] text-slate-600 dark:text-slate-300 truncate">
              Mengacu pada {activeSessionRefImages.length} gambar rujukan di sesi ini
            </span>
          </div>
          <button
            type="button"
            onClick={() =>
              setDismissedRefMsgBySession((prev) => ({
                ...prev,
                [activeCompositeKey]: latestRefMessage.id,
              }))
            }
            className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0"
            title="Lepas gambar rujukan sesi untuk pesan berikutnya"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* Pending Reference Images Preview */}
      {(pendingImages.length > 0 || attachError) && (
        <div className="px-3 py-2 bg-[#F1F5FB] dark:bg-[#0C121F] border-t border-[#DFE7F2] dark:border-slate-800 space-y-1.5 shrink-0">
          {pendingImages.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {pendingImages.map((img) => (
                <div
                  key={img.id}
                  className="relative group rounded-lg overflow-hidden border border-[#C7D6EA] dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <button
                    type="button"
                    onClick={() => setPreviewImage(img)}
                    className="block"
                    title={img.name}
                  >
                    <img
                      src={img.dataUrl}
                      alt={img.name}
                      className="w-14 h-14 object-cover block"
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingImages((prev) => prev.filter((p) => p.id !== img.id))}
                    className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-slate-900/80 text-white flex items-center justify-center hover:bg-rose-600 transition-colors"
                    title="Hapus gambar"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
          {attachError && (
            <div className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
              {attachError}
            </div>
          )}
        </div>
      )}

      {/* Input Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendPrompt(input);
        }}
        className="p-3 bg-white dark:bg-[#131C2E] border-t border-[#DFE7F2] dark:border-slate-800 flex items-center gap-2 shrink-0"
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              void handleAttachFiles(e.target.files);
              e.target.value = '';
            }
          }}
        />
        <button
          type="button"
          disabled={loadingSessionKey !== null || pendingImages.length >= MAX_IMAGES_PER_PROMPT}
          onClick={() => fileInputRef.current?.click()}
          className="p-2 rounded-lg bg-[#F1F5FB] hover:bg-[#E3ECF8] disabled:opacity-40 border border-[#D4DFED] text-slate-600 hover:text-indigo-600 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-slate-300 dark:hover:text-blue-400 transition-colors shrink-0"
          title="Lampirkan gambar rujukan (atau paste Ctrl+V / drag & drop)"
        >
          <ImagePlus className="w-3.5 h-3.5" />
        </button>
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onPaste={(e) => {
            const items = e.clipboardData?.items;
            if (!items) return;
            const imageFiles: File[] = [];
            for (let i = 0; i < items.length; i++) {
              if (items[i].type.startsWith('image/')) {
                const f = items[i].getAsFile();
                if (f) imageFiles.push(f);
              }
            }
            if (imageFiles.length > 0) {
              e.preventDefault();
              void handleAttachFiles(imageFiles);
            }
          }}
          disabled={loadingSessionKey !== null}
          placeholder={
            pendingImages.length > 0
              ? 'Tambahkan instruksi untuk gambar rujukan...'
              : 'Instruksikan AI atau attach/paste gambar...'
          }
          className="flex-1 bg-[#F7FAFE] dark:bg-[#0B1120] border border-[#D4DFED] dark:border-slate-700 focus:border-indigo-400 rounded-lg px-3 py-2 text-xs text-slate-800 dark:text-slate-100 outline-none"
        />
        <button
          type="submit"
          disabled={loadingSessionKey !== null || (!input.trim() && pendingImages.length === 0)}
          className="p-2 rounded-lg bg-indigo-500 hover:bg-indigo-600 disabled:opacity-40 dark:bg-blue-600 dark:hover:bg-blue-500 text-white transition-colors shrink-0"
          title="Kirim ke AI Agent"
        >
          <Send className="w-3.5 h-3.5" />
        </button>
      </form>

      {/* Lightbox Image Preview Modal */}
      {previewImage && (
        <div
          onClick={() => setPreviewImage(null)}
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-2xl max-h-[85vh] bg-white dark:bg-slate-900 rounded-xl border border-slate-700 overflow-hidden shadow-2xl flex flex-col"
          >
            <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 truncate">
                {previewImage.name}
              </span>
              <button
                type="button"
                onClick={() => setPreviewImage(null)}
                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={previewImage.dataUrl}
              alt={previewImage.name}
              className="max-w-full max-h-[75vh] object-contain bg-slate-100 dark:bg-slate-950"
            />
          </div>
        </div>
      )}
    </aside>
  );
};
