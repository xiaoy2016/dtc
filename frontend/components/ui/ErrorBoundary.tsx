import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  /** 标签，用于标识出错的功能模块 */
  label?: string;
}

interface State {
  error: Error | null;
}

/**
 * 捕获子树渲染错误，避免整页白屏看不到任何信息。
 * 出错时在界面上直接展示错误堆栈，方便排查。
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ErrorBoundary]', this.props.label ?? '', error, info);
  }

  handleReset = () => {
    this.setState({ error: null });
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="m-4 p-6 bg-rose-50 border border-rose-200 rounded-2xl text-slate-800">
        <div className="flex items-center gap-2 mb-3">
          <span className="text-rose-600 font-bold text-lg">⚠</span>
          <h3 className="font-bold text-rose-700">
            {this.props.label ? `${this.props.label} 渲染出错` : '页面渲染出错'}
          </h3>
        </div>
        <p className="text-sm text-slate-700 mb-2 font-mono break-all">{error.message}</p>
        {error.stack && (
          <pre className="text-[11px] text-slate-500 bg-white/60 p-3 rounded-lg overflow-auto max-h-64 whitespace-pre-wrap break-all">
            {error.stack}
          </pre>
        )}
        <button
          onClick={this.handleReset}
          className="mt-4 px-4 py-2 bg-white border border-rose-200 rounded-lg text-sm font-bold text-rose-600 hover:bg-rose-100 transition-colors"
        >
          重试
        </button>
      </div>
    );
  }
}
