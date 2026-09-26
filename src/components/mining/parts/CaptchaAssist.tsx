/**
 * 验证码/登录墙人工协助横幅（v1.1 · OCR 盯盘架构）
 *
 * 巡航检测到验证码/登录墙 → 主进程暂停并截图 + OCR → 此处展示现场（每 5s 自动刷新），
 * 人工在巡航执行窗（前台可见）完成验证/登录后点「完成验证，继续挖掘」，
 * 主进程复检画面清除后自动恢复巡航。
 */
import { useEffect, useState } from 'react';
import { ShieldAlert, KeyRound, CheckCircle2, Square, ZoomIn, ZoomOut } from 'lucide-react';
import { useMiningStore } from '@/store/mining';

export default function CaptchaAssist() {
  const { captcha, resolveCaptcha, abort } = useMiningStore();
  const [zoomed, setZoomed] = useState(false);

  // 快捷键：Enter = 确认已完成验证继续（输入框/文本域中的 Enter 不触发，避免误恢复巡航）
  useEffect(() => {
    if (!captcha) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.shiftKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return;
      e.preventDefault();
      void resolveCaptcha();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [captcha !== null]);

  if (!captcha) return null;

  const isLogin = captcha.kind === 'login';
  const title = isLogin ? '检测到登录墙 —— 巡航已暂停' : '检测到验证码 —— 巡航已暂停';
  const guide = isLogin
    ? '请在巡航执行窗内直接登录（扫码/验证码均可），或先到「渠道配置」登录对应平台账号。登录成功后画面会自动放行。'
    : '请在巡航执行窗内手动完成验证（滑块/拼图等），窗口请保持可见、不要最小化。完成后画面验证码消失会自动恢复巡航，也可点下方按钮主动确认。';

  return (
    <div className="bg-rose-50 border border-rose-300 rounded-xl p-4 flex flex-col gap-3 shadow-sm">
      <div className="flex items-center gap-2 flex-wrap">
        {isLogin ? (
          <KeyRound size={17} className="text-rose-600" />
        ) : (
          <ShieldAlert size={17} className="text-rose-600" />
        )}
        <span className="text-sm font-semibold text-rose-700">{title}</span>
        <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-100 text-rose-600 font-bold">
          本批第 {captcha.count} 次
        </span>
        <span className="text-xs text-rose-600/80">系统已截图 + OCR 辅助识别，等待人工操作</span>
      </div>

      <div className="flex gap-3 flex-wrap">
        {/* 现场截图（点击放大/缩小） */}
        {captcha.base64 && (
          <button
            onClick={() => setZoomed((v) => !v)}
            title="点击放大/缩小"
            className="relative rounded-lg overflow-hidden border border-rose-200 bg-white shrink-0"
          >
            <img
              src={`data:image/jpeg;base64,${captcha.base64}`}
              alt="现场截图"
              draggable={false}
              className={`object-contain transition-all ${zoomed ? 'w-[560px]' : 'w-64'}`}
            />
            <span className="absolute right-1 top-1 bg-black/40 text-white rounded p-0.5">
              {zoomed ? <ZoomOut size={12} /> : <ZoomIn size={12} />}
            </span>
          </button>
        )}

        {/* OCR 识别结果 + 指引 */}
        <div className="flex-1 min-w-[220px] flex flex-col gap-2">
          <div className="text-xs text-slate-700 bg-white rounded-lg border border-rose-100 p-2">
            <div className="font-medium text-rose-600 mb-1">画面 OCR 识别（辅助判断）</div>
            {captcha.ocrText ? (
              <pre className="whitespace-pre-wrap text-[11px] text-slate-600 max-h-32 overflow-auto">
                {captcha.ocrText}
              </pre>
            ) : (
              <span className="text-[11px] text-slate-400">（OCR 未识别出文本，请直接看执行窗画面操作）</span>
            )}
          </div>
          <div className="text-[11px] text-slate-600">{guide}</div>
          <div className="text-[10px] text-slate-400">检测特征：{captcha.detail || '—'}｜Enter = 确认已完成</div>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <button
          onClick={() => void resolveCaptcha()}
          className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700"
        >
          <CheckCircle2 size={14} /> 完成验证，继续挖掘（Enter）
        </button>
        <button
          onClick={() => void abort()}
          className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white border border-slate-200 text-slate-600 text-sm hover:border-rose-300 hover:text-rose-600"
        >
          <Square size={13} /> 停止巡航
        </button>
      </div>
    </div>
  );
}
