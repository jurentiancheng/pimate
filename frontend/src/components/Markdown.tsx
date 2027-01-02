/** Markdown 渲染（仅用于助手回答）：react-markdown 输出 React 节点，不做 innerHTML，天然免 XSS */
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useState, type ReactNode } from 'react';
import { codeBlockText } from '../codeBlock';

/** 复制成功后的反馈文案显示时长（ms）：短暂显示「已复制」后恢复 */
const COPIED_MS = 1500;

/** 代码块复制按钮（issue #40）：点击把代码块原始文本写入剪贴板，按钮短暂显示「已复制」 */
function CodeCopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-link md-copy"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), COPIED_MS);
        });
      }}
    >
      {copied ? '已复制' : '复制'}
    </button>
  );
}

export function Markdown({ text }: { text: string }) {
  return (
    <div className="md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: (props) => <a {...props} target="_blank" rel="noreferrer noopener" />,
          // 表格可能比气泡宽，套一层横向滚动容器
          table: (props) => (
            <div className="md-table-wrap">
              <table {...props} />
            </div>
          ),
          // fenced 代码块（issue #40）：pre 右上角渲染「复制」按钮，复制代码块原始文本
          //（不含围栏与语言标注行）；行内 code 不经过这里，天然不带按钮。
          // 流式输出中的代码块同样渲染按钮（复制的是当前已到达的部分文本）。
          pre: (props) => {
            const children = (props as { children?: ReactNode }).children;
            return (
              <div className="md-pre-wrap">
                <pre {...props} />
                <CodeCopyButton text={codeBlockText(children)} />
              </div>
            );
          },
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}