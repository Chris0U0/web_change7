import { useEffect, useState, useCallback } from 'react'
import { useSimulationParamsStore } from '@/store/simulation'

const API_BASE = import.meta.env.VITE_API_BASE || 'http://localhost:3000'

/**
 * 左半边窗口，用于显示由后端 Python 脚本根据文件输入生成的动态 HTML。
 * 当有 dirname 时，可请求 /sld-mesh-view 获取 HTML 并在此展示。
 */
export function EmbeddedHtmlPanel() {
  const name = useSimulationParamsStore('name')
  const dirname = useSimulationParamsStore('dirname')
  const [viewerUrl, setViewerUrl] = useState<string>('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loadHtml = useCallback(async () => {
    if (!dirname) {
      setError('请先选择目录 (dirname)')
      return
    }
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({ dirname })
      if (name) params.set('name', name)
      const res = await fetch(`${API_BASE}/sld-mesh-view?${params}`)
      const contentType = res.headers.get('content-type') || ''
      const raw = await res.text()
      if (!res.ok) throw new Error(raw || `HTTP ${res.status}`)
      if (!contentType.includes('application/json')) {
        throw new Error(`接口返回非 JSON（可能请求到了前端页面）。请确认后端运行在 ${API_BASE}。`)
      }
      const data = JSON.parse(raw) as { success?: boolean; url?: string; error?: string }
      if (!data?.url) throw new Error(data?.error || '未返回 viewer url')
      setViewerUrl(data.url)
    } catch (e: any) {
      setError(e?.message || '加载失败')
      setViewerUrl('')
    } finally {
      setLoading(false)
    }
  }, [dirname, name])

  // 当用户导入/切换目录或项目名时自动刷新
  useEffect(() => {
    if (!dirname) return
    void loadHtml()
  }, [dirname, name, loadHtml])

  return (
    <div className="flex h-full w-full flex-col border-r border-sidebar-border bg-sidebar">
      <div className="flex items-center justify-between gap-2 border-b border-sidebar-border px-3 py-2">
        <span className="text-sm font-medium text-sidebar-foreground">SLD Mesh 视图</span>
        <div className="flex items-center gap-2">
          {dirname && (
            <button
              type="button"
              onClick={loadHtml}
              disabled={loading}
              className="rounded bg-sidebar-accent px-2 py-1 text-xs text-sidebar-accent-foreground hover:bg-sidebar-accent/80 disabled:opacity-50"
            >
              {loading ? '加载中…' : '刷新'}
            </button>
          )}
        </div>
      </div>
      <div className="relative flex-1 min-h-0">
        {error && (
          <div className="absolute left-2 top-2 z-10 rounded bg-destructive/90 px-2 py-1 text-xs text-destructive-foreground">
            {error}
          </div>
        )}
        {viewerUrl ? (
          <iframe
            title="SLD Mesh 嵌入视图"
            src={`${API_BASE}${viewerUrl}`}
            className="h-full w-full border-0 bg-white"
            sandbox="allow-scripts allow-same-origin"
          />
        ) : (
          <div className="flex h-full items-center justify-center bg-sidebar/50 text-sm text-sidebar-foreground/70">
            {dirname ? '点击「刷新」根据当前目录生成并显示 HTML' : '选择目录后可在此生成并显示 HTML'}
          </div>
        )}
      </div>
    </div>
  )
}
