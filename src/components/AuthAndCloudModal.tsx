import React, { useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Database,
  History,
  LogOut,
  Plus,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import type { PanelProject, ValidationIssue } from '../types/panel.ts';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: string;
}

export interface SimulationRunRow {
  id: number;
  totalLoadKw: number;
  utilizationPct: number;
  criticalCount: number;
  warningCount: number;
  infoCount: number;
  plcPowerOk: boolean;
  issues: ValidationIssue[];
  createdAt: string;
}

interface AuthAndCloudModalProps {
  open: boolean;
  mode: 'auth' | 'cloud' | 'share';
  dbConnected: boolean;
  dbDialect?: 'postgresql' | 'sqlite';
  dbError?: string;
  user: AuthUser | null;
  cloudProjects: PanelProject[];
  currentProject: PanelProject;
  validationRuns: SimulationRunRow[];
  onClose: () => void;
  onAuthSuccess: (token: string, user: AuthUser) => void;
  onLogout: () => void;
  onSaveProjectToCloud: () => Promise<void>;
  onCreateNewCloudProject: () => Promise<void>;
  onLoadCloudProject: (project: PanelProject) => void;
  onDeleteCloudProject: (id: string) => Promise<void>;
  onRunServerValidation: () => Promise<void>;
  onTogglePublicShare: (isPublic: boolean) => Promise<void>;
}

export const AuthAndCloudModal: React.FC<AuthAndCloudModalProps> = ({
  open,
  mode,
  dbConnected,
  dbDialect,
  dbError,
  user,
  cloudProjects,
  currentProject,
  validationRuns,
  onClose,
  onAuthSuccess,
  onLogout,
  onSaveProjectToCloud,
  onCreateNewCloudProject,
  onLoadCloudProject,
  onDeleteCloudProject,
  onRunServerValidation,
  onTogglePublicShare,
}) => {
  const [authTab, setAuthTab] = useState<'login' | 'register'>('register');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);

  if (!open) return null;

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setBusy(true);
    try {
      const endpoint = authTab === 'register' ? '/api/auth/register' : '/api/auth/login';
      const body =
        authTab === 'register'
          ? { email, password, fullName }
          : { email, password };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Authentication failed');
        return;
      }
      onAuthSuccess(data.token, data.user);
    } catch {
      setErrorMsg('Network error communicating with backend server.');
    } finally {
      setBusy(false);
    }
  };

  const dbLabel = dbDialect === 'sqlite' ? 'SQLite (Local DB)' : 'PostgreSQL';

  const shareUrl = currentProject.shareSlug
    ? `${window.location.origin}/?share=${currentProject.shareSlug}`
    : null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 dark:bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-[#F9FBFE] dark:bg-[#0F1623] border border-[#D4DFED] dark:border-slate-800 rounded-lg shadow-2xl overflow-hidden text-slate-800 dark:text-slate-100">
        {/* Modal Header */}
        <div className="px-5 py-3.5 border-b border-[#DFE7F2] dark:border-slate-800 flex items-center justify-between bg-[#F2F6FC] dark:bg-[#0F1623]">
          <div className="flex items-center gap-2.5">
            <Database className="w-4 h-4 text-indigo-600 dark:text-blue-400" />
            <h2 className="text-sm font-semibold">
              {mode === 'share'
                ? 'Share Panel Design'
                : user
                ? `${dbLabel} Workspace`
                : 'Panel Studio Account'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white rounded hover:bg-[#E4ECF7] dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[80vh] overflow-y-auto dark-scroll">
          {!dbConnected && (
            <div className="p-3 rounded-md bg-[#FEF5E2] border border-[#F3D79B] text-amber-900 dark:bg-amber-950/50 dark:border-amber-500/40 dark:text-amber-200 text-xs space-y-1">
              <div className="font-semibold">Database not connected</div>
              <p className="text-amber-800 dark:text-amber-300/90 leading-relaxed">
                Configure PostgreSQL (<code className="font-mono-tabular bg-amber-200/60 dark:bg-black/40 px-1 rounded">DB_HOST</code>,{' '}
                <code className="font-mono-tabular bg-amber-200/60 dark:bg-black/40 px-1 rounded">DB_USER</code>,{' '}
                <code className="font-mono-tabular bg-amber-200/60 dark:bg-black/40 px-1 rounded">DB_PASSWORD</code>) or set{' '}
                <code className="font-mono-tabular bg-amber-200/60 dark:bg-black/40 px-1 rounded">DB_DIALECT=sqlite</code> for a local SQLite database file.
              </p>
              {dbError && <div className="text-[11px] opacity-80 font-mono-tabular">{dbError}</div>}
            </div>
          )}

          {mode === 'share' ? (
            <div className="space-y-4">
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Publish a read-only link for <span className="font-semibold text-slate-900 dark:text-white">{currentProject.name}</span> stored in {dbLabel} so colleagues can inspect the wiring diagram and equipment specification.
              </p>
              {!user ? (
                <div className="p-3 rounded-md bg-[#EEF3FA] border border-[#D4DFED] text-slate-600 dark:bg-[#141E33] dark:border-slate-800 dark:text-slate-300 text-xs">
                  Sign in first to save this project to {dbLabel} and generate a public share link.
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between p-3 rounded-md bg-[#EEF3FA] border border-[#D4DFED] dark:bg-[#141E33] dark:border-slate-800">
                    <div>
                      <div className="text-xs font-semibold">Public read-only link</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {currentProject.isPublic ? 'Anyone with link can view' : 'Private to your account'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onTogglePublicShare(!currentProject.isPublic)}
                      className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                        currentProject.isPublic
                          ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                          : 'bg-indigo-500 text-white hover:bg-indigo-600 dark:bg-blue-600 dark:hover:bg-blue-500'
                      }`}
                    >
                      {currentProject.isPublic ? 'Enabled' : 'Enable Share'}
                    </button>
                  </div>
                  {currentProject.isPublic && shareUrl && (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={shareUrl}
                        className="flex-1 bg-white dark:bg-[#151F32] border border-[#D4DFED] dark:border-slate-700 rounded-md px-3 py-1.5 text-xs font-mono-tabular text-slate-800 dark:text-slate-200"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(shareUrl);
                          setCopiedShare(true);
                          setTimeout(() => setCopiedShare(false), 2000);
                        }}
                        className="px-3 py-1.5 rounded-md bg-indigo-500 hover:bg-indigo-600 dark:bg-blue-600 dark:hover:bg-blue-500 text-xs font-semibold text-white flex items-center gap-1"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                        {copiedShare ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          ) : !user ? (
            <form onSubmit={handleAuthSubmit} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-1 bg-[#EAEFF7] dark:bg-[#151F32] p-0.5 rounded-md border border-[#D4DFED] dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('register');
                    setErrorMsg(null);
                  }}
                  className={`py-1.5 text-xs font-semibold rounded transition-colors ${
                    authTab === 'register'
                      ? 'bg-white text-indigo-700 shadow-2xs dark:bg-blue-600 dark:text-white'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  Create account
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('login');
                    setErrorMsg(null);
                  }}
                  className={`py-1.5 text-xs font-semibold rounded transition-colors ${
                    authTab === 'login'
                      ? 'bg-white text-indigo-700 shadow-2xs dark:bg-blue-600 dark:text-white'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  Sign in
                </button>
              </div>

              {authTab === 'register' && (
                <label className="block">
                  <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300 block mb-1">
                    Full name
                  </span>
                  <input
                    type="text"
                    required
                    minLength={2}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g. Budi Santoso"
                    className="w-full bg-white dark:bg-[#151F32] border border-[#D4DFED] dark:border-slate-700 focus:border-indigo-400 dark:focus:border-blue-500 rounded-md px-3 py-2 text-xs text-slate-800 dark:text-white outline-none"
                  />
                </label>
              )}

              <label className="block">
                <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300 block mb-1">
                  Email address
                </span>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="engineer@company.com"
                  className="w-full bg-white dark:bg-[#151F32] border border-[#D4DFED] dark:border-slate-700 focus:border-indigo-400 dark:focus:border-blue-500 rounded-md px-3 py-2 text-xs text-slate-800 dark:text-white outline-none"
                />
              </label>

              <label className="block">
                <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300 block mb-1">
                  Password
                </span>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                  className="w-full bg-white dark:bg-[#151F32] border border-[#D4DFED] dark:border-slate-700 focus:border-indigo-400 dark:focus:border-blue-500 rounded-md px-3 py-2 text-xs text-slate-800 dark:text-white outline-none"
                />
              </label>

              {errorMsg && (
                <div className="p-2.5 rounded-md bg-[#FDECEC] border border-[#F5B7B7] text-rose-700 dark:bg-red-950/60 dark:border-red-500/40 dark:text-red-200 text-xs">
                  {errorMsg}
                </div>
              )}

              <button
                type="submit"
                disabled={busy || !dbConnected}
                className="w-full py-2.5 rounded-md bg-indigo-500 hover:bg-indigo-600 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-40 text-xs font-semibold text-white transition-colors"
              >
                {busy
                  ? 'Processing...'
                  : authTab === 'register'
                  ? `Create ${dbDialect === 'sqlite' ? 'Local' : 'Cloud'} Account`
                  : 'Sign In'}
              </button>
            </form>
          ) : (
            <div className="space-y-5">
              <div className="flex items-center justify-between p-3 rounded-md bg-[#EEF3FA] border border-[#D4DFED] dark:bg-[#141E33] dark:border-slate-800">
                <div>
                  <div className="text-xs font-semibold text-slate-800 dark:text-white">{user.fullName}</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">{user.email}</div>
                </div>
                <button
                  type="button"
                  onClick={onLogout}
                  className="px-2.5 py-1.5 rounded-md bg-white hover:bg-slate-100 border border-[#D4DFED] text-slate-600 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-slate-300 text-xs flex items-center gap-1.5"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign out
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={onSaveProjectToCloud}
                  className="flex-1 py-2 px-3 rounded-md bg-indigo-500 hover:bg-indigo-600 dark:bg-blue-600 dark:hover:bg-blue-500 text-xs font-semibold text-white flex items-center justify-center gap-1.5"
                >
                  <Cloud className="w-3.5 h-3.5" />
                  Save Current Panel
                </button>
                <button
                  type="button"
                  onClick={onCreateNewCloudProject}
                  className="py-2 px-3 rounded-md bg-white hover:bg-slate-100 border border-[#D4DFED] text-slate-700 dark:bg-[#162033] dark:hover:bg-slate-800 dark:border-slate-700 dark:text-slate-200 text-xs font-medium flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Save as New
                </button>
                <button
                  type="button"
                  onClick={onRunServerValidation}
                  className="py-2 px-3 rounded-md bg-emerald-600 hover:bg-emerald-500 dark:bg-emerald-700 dark:hover:bg-emerald-600 text-xs font-semibold text-white flex items-center gap-1.5"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Record Audit
                </button>
              </div>

              <div>
                <div className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase mb-2">
                  Saved Panels in {dbLabel} ({cloudProjects.length})
                </div>
                <div className="space-y-1.5">
                  {cloudProjects.map((proj) => (
                    <div
                      key={proj.id}
                      className={`p-2.5 rounded-md border flex items-center justify-between gap-2 ${
                        proj.id === currentProject.id
                          ? 'bg-[#E6EDFF] border-indigo-400 dark:bg-[#172540] dark:border-blue-500/60'
                          : 'bg-white border-[#D8E2F0] hover:border-indigo-300 dark:bg-[#141D2F] dark:border-slate-800 dark:hover:border-slate-700'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onLoadCloudProject(proj)}
                        className="text-left min-w-0 flex-1"
                      >
                        <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                          {proj.name}
                        </div>
                        <div className="text-[10.5px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                          {proj.components.length} devices · {proj.wires.length} wires ·{' '}
                          {proj.settings.phases}ph {proj.settings.voltageV}V
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteCloudProject(proj.id)}
                        className="p-1.5 text-slate-400 hover:text-rose-600 dark:text-slate-500 dark:hover:text-red-400 rounded hover:bg-slate-100 dark:hover:bg-slate-800/70"
                        title="Delete project"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {validationRuns.length > 0 && (
                <div>
                  <div className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase mb-2 flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5" />
                    Validation Audit History
                  </div>
                  <div className="space-y-1">
                    {validationRuns.slice(0, 5).map((run) => (
                      <div
                        key={run.id}
                        className="px-3 py-2 rounded-md bg-white border border-[#D8E2F0] dark:bg-[#141D2F] dark:border-slate-800 flex items-center justify-between text-[11px] font-mono-tabular"
                      >
                        <span className="text-slate-700 dark:text-slate-300">
                          {run.totalLoadKw} kW ({run.utilizationPct}%)
                        </span>
                        <span className="flex items-center gap-2">
                          <span className="text-rose-600 dark:text-red-400">{run.criticalCount} crit</span>
                          <span className="text-amber-600 dark:text-amber-400">{run.warningCount} warn</span>
                          <span className="text-slate-400 dark:text-slate-500">
                            {new Date(run.createdAt).toLocaleTimeString()}
                          </span>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
