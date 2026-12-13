// Render check scenarios for `orca plugin check` and `orca plugin shot`.
import { defineCheck } from 'orca/testing'
import type { BoardSnapshot } from './protocol'

const now = Date.UTC(2026, 11, 5, 1, 10, 0)

function makeSnapshot(overrides: Partial<BoardSnapshot> = {}): BoardSnapshot {
  return {
    cards: [],
    workspaces: [
      { name: '后端接口服务', repo: 'acme-platform', reviewCount: 2, workingCount: 1 },
      { name: '前端改版', repo: 'web-client', reviewCount: 1, workingCount: 0 }
    ],
    focusedWorkspace: '后端接口服务',
    settings: {
      workspaceScope: 'all',
      showCompleted: false,
      showLastReply: true,
      notifyOnReviewReady: false,
      hiddenWorkspaces: []
    },
    counts: { review: 0, working: 0, done: 0 },
    refreshedAt: now,
    error: null,
    ...overrides
  }
}

export default defineCheck({
  empty: {
    requests: {
      'board.get': () => makeSnapshot()
    }
  },
  review_queue: {
    requests: {
      'board.get': () =>
        makeSnapshot({
          cards: [
            {
              id: 's-1',
              kind: 'chat',
              agent: 'antigravity',
              rawState: 'waiting',
              bucket: 'review',
              needsDecision: true,
              activeChildCount: 0,
              waitingForChildren: false,
              worktreeId: 'wt-1',
              workspace: '前端改版',
              repo: 'web-client',
              paneKey: 'p-1',
              title: '首页导航与交互方案确认',
              replyPreview: '已整理好两版首屏导航文案和按钮层级，请确认采用方案一还是方案二后再推送上线。',
              updatedAt: now - 3 * 60 * 1000,
              reviewSinceAt: now - 3 * 60 * 1000,
              completedAt: null
            },
            {
              id: 's-2',
              kind: 'chat',
              agent: 'antigravity',
              rawState: 'done',
              bucket: 'review',
              needsDecision: false,
              activeChildCount: 0,
              waitingForChildren: false,
              worktreeId: 'wt-2',
              workspace: '后端接口服务',
              repo: 'acme-platform',
              paneKey: 'p-2',
              title: '登录鉴权中间件重构',
              replyPreview: '已完成会话刷新与权限中间件拆分，42 项集成测试全部通过，可以开始代码审查。',
              updatedAt: now - 12 * 60 * 1000,
              reviewSinceAt: now - 12 * 60 * 1000,
              completedAt: null
            },
            {
              id: 's-3',
              kind: 'chat',
              agent: 'codex',
              rawState: 'done',
              bucket: 'working',
              needsDecision: false,
              activeChildCount: 2,
              waitingForChildren: true,
              worktreeId: 'wt-2',
              workspace: '后端接口服务',
              repo: 'acme-platform',
              paneKey: 'p-3',
              title: '多路并发压测与日志排查',
              replyPreview: '',
              updatedAt: now - 45 * 1000,
              reviewSinceAt: null,
              completedAt: null
            },
            {
              id: 's-4',
              kind: 'chat',
              agent: 'claude',
              rawState: 'done',
              bucket: 'done',
              needsDecision: false,
              activeChildCount: 0,
              waitingForChildren: false,
              worktreeId: 'wt-3',
              workspace: '运维脚本',
              repo: 'infra-ops',
              paneKey: 'p-4',
              title: '容器镜像构建提速排查',
              replyPreview: '构建耗时已从 8 分钟降到 90 秒。',
              updatedAt: now - 2 * 60 * 60 * 1000,
              reviewSinceAt: null,
              completedAt: now - 60 * 60 * 1000
            }
          ],
          counts: { review: 2, working: 1, done: 1 }
        })
    }
  },
  with_completed_enabled: {
    requests: {
      'board.get': () =>
        makeSnapshot({
          settings: {
            workspaceScope: 'all',
            showCompleted: true,
            showLastReply: true,
            notifyOnReviewReady: false,
            hiddenWorkspaces: []
          },
          cards: [
            {
              id: 's-4',
              kind: 'chat',
              agent: 'claude',
              rawState: 'done',
              bucket: 'done',
              needsDecision: false,
              activeChildCount: 0,
              waitingForChildren: false,
              worktreeId: 'wt-3',
              workspace: '运维脚本',
              repo: 'infra-ops',
              paneKey: 'p-4',
              title: '容器镜像构建提速排查',
              replyPreview: '构建耗时已从 8 分钟降到 90 秒。',
              updatedAt: now - 2 * 60 * 60 * 1000,
              reviewSinceAt: null,
              completedAt: now - 60 * 60 * 1000
            }
          ],
          counts: { review: 0, working: 0, done: 1 }
        })
    }
  },
  working_hierarchy_collapsed: {
    requests: {
      'board.get': () =>
        makeSnapshot({
          workspaces: [
            { name: '主协调代理', repo: 'Bots', reviewCount: 0, workingCount: 1 },
            { name: '后端接口服务', repo: 'acme-platform', reviewCount: 0, workingCount: 1 },
            { name: '前端改版', repo: 'web-client', reviewCount: 0, workingCount: 1 }
          ],
          cards: [
            {
              id: 'boss-1',
              kind: 'chat',
              agent: 'claude',
              rawState: 'done',
              bucket: 'working',
              needsDecision: false,
              activeChildCount: 2,
              waitingForChildren: true,
              worktreeId: 'folder:boss',
              workspace: '主协调代理',
              repo: 'Bots',
              paneKey: 'p-boss',
              title: '主协调代理',
              replyPreview: '已派发执行子任务。',
              updatedAt: now - 60 * 1000,
              reviewSinceAt: null,
              completedAt: null
            },
            {
              id: 'sub-1',
              kind: 'chat',
              agent: 'claude',
              rawState: 'done',
              bucket: 'working',
              needsDecision: false,
              activeChildCount: 1,
              waitingForChildren: true,
              parentId: 'boss-1',
              worktreeId: 'wt-2',
              workspace: '后端接口服务',
              repo: 'acme-platform',
              paneKey: 'p-sub',
              title: '鉴权与路由重构子主控',
              replyPreview: '',
              updatedAt: now - 30 * 1000,
              reviewSinceAt: null,
              completedAt: null
            },
            {
              id: 'leaf-1',
              kind: 'chat',
              agent: 'claude',
              rawState: 'working',
              bucket: 'working',
              needsDecision: false,
              activeChildCount: 0,
              waitingForChildren: false,
              parentId: 'sub-1',
              worktreeId: 'wt-1',
              workspace: '前端改版',
              repo: 'web-client',
              paneKey: 'p-leaf',
              title: '补充父子层级展开收起单测',
              replyPreview: '',
              updatedAt: now - 10 * 1000,
              reviewSinceAt: null,
              completedAt: null
            }
          ],
          counts: { review: 0, working: 3, done: 0 }
        })
    }
  },
  working_hierarchy_expanded: {
    persisted: {
      plugin: {
        workingExpandedOverrides: {
          'boss-1': true,
          'sub-1': true
        }
      }
    },
    requests: {
      'board.get': () =>
        makeSnapshot({
          workspaces: [
            { name: '主协调代理', repo: 'Bots', reviewCount: 0, workingCount: 1 },
            { name: '后端接口服务', repo: 'acme-platform', reviewCount: 0, workingCount: 1 },
            { name: '前端改版', repo: 'web-client', reviewCount: 0, workingCount: 1 }
          ],
          cards: [
            {
              id: 'boss-1',
              kind: 'chat',
              agent: 'claude',
              rawState: 'done',
              bucket: 'working',
              needsDecision: false,
              activeChildCount: 2,
              waitingForChildren: true,
              worktreeId: 'folder:boss',
              workspace: '主协调代理',
              repo: 'Bots',
              paneKey: 'p-boss',
              title: '主协调代理',
              replyPreview: '已派发执行子任务。',
              updatedAt: now - 60 * 1000,
              reviewSinceAt: null,
              completedAt: null
            },
            {
              id: 'sub-1',
              kind: 'chat',
              agent: 'claude',
              rawState: 'done',
              bucket: 'working',
              needsDecision: false,
              activeChildCount: 1,
              waitingForChildren: true,
              parentId: 'boss-1',
              worktreeId: 'wt-2',
              workspace: '后端接口服务',
              repo: 'acme-platform',
              paneKey: 'p-sub',
              title: '鉴权与路由重构子主控',
              replyPreview: '',
              updatedAt: now - 30 * 1000,
              reviewSinceAt: null,
              completedAt: null
            },
            {
              id: 'leaf-1',
              kind: 'chat',
              agent: 'claude',
              rawState: 'working',
              bucket: 'working',
              needsDecision: false,
              activeChildCount: 0,
              waitingForChildren: false,
              parentId: 'sub-1',
              worktreeId: 'wt-1',
              workspace: '前端改版',
              repo: 'web-client',
              paneKey: 'p-leaf',
              title: '补充父子层级展开收起单测',
              replyPreview: '',
              updatedAt: now - 10 * 1000,
              reviewSinceAt: null,
              completedAt: null
            }
          ],
          counts: { review: 0, working: 3, done: 0 }
        })
    }
  },
  bot_summary_titles: {
    requests: {
      'board.get': () =>
        makeSnapshot({
          settings: {
            workspaceScope: 'all',
            showCompleted: true,
            showLastReply: true,
            notifyOnReviewReady: false,
            hiddenWorkspaces: []
          },
          workspaces: [
            { name: 'CoordBot', repo: 'Bots', reviewCount: 0, workingCount: 1 },
            { name: 'DocBot', repo: 'Bots', reviewCount: 1, workingCount: 0 },
            { name: 'VideoBot', repo: 'Bots', reviewCount: 0, workingCount: 1 },
            { name: 'IdleBot', repo: 'Bots', reviewCount: 1, workingCount: 0 }
          ],
          focusedWorkspace: 'CoordBot',
          cards: [
            {
              id: 'bot-review-1',
              kind: 'chat',
              agent: 'claude',
              rawState: 'done',
              bucket: 'review',
              needsDecision: false,
              activeChildCount: 0,
              waitingForChildren: false,
              botName: 'DocBot',
              taskSummary: 'v1.3 发布说明',
              taskSummaryFull: '整理 v1.3 发布说明与升级指引完整文档',
              worktreeId: 'folder:doc',
              workspace: 'DocBot',
              repo: 'Bots',
              paneKey: 'p-doc',
              title: 'DocBot',
              replyPreview: '已整理好版本变更日志与回滚步骤，等你确认。',
              updatedAt: now - 4 * 60 * 1000,
              reviewSinceAt: now - 4 * 60 * 1000,
              completedAt: null
            },
            {
              id: 'bot-review-bare',
              kind: 'chat',
              agent: 'claude',
              rawState: 'done',
              bucket: 'review',
              needsDecision: false,
              activeChildCount: 0,
              waitingForChildren: false,
              botName: 'IdleBot',
              worktreeId: 'folder:idle',
              workspace: 'IdleBot',
              repo: 'Bots',
              paneKey: 'p-idle',
              title: 'IdleBot',
              replyPreview: '好的，随时告诉我下一步安排。',
              updatedAt: now - 8 * 60 * 1000,
              reviewSinceAt: now - 8 * 60 * 1000,
              completedAt: null
            },
            {
              id: 'bot-working-parent',
              kind: 'chat',
              agent: 'claude',
              rawState: 'done',
              bucket: 'working',
              needsDecision: false,
              activeChildCount: 2,
              waitingForChildren: true,
              botName: 'CoordBot',
              taskSummary: 'review-board 父层摘要',
              taskSummaryFull: '评估并改造 review-board 父层级标题增加简短任务摘要',
              worktreeId: 'folder:coord',
              workspace: 'CoordBot',
              repo: 'Bots',
              paneKey: 'p-coord',
              title: 'CoordBot',
              replyPreview: '已派发两个子任务并行处理。',
              updatedAt: now - 40 * 1000,
              reviewSinceAt: null,
              completedAt: null
            },
            {
              id: 'bot-working-child-1',
              kind: 'chat',
              agent: 'claude',
              rawState: 'working',
              bucket: 'working',
              needsDecision: false,
              activeChildCount: 0,
              waitingForChildren: false,
              parentId: 'bot-working-parent',
              worktreeId: 'wt-api',
              workspace: '后端接口服务',
              repo: 'acme-platform',
              paneKey: 'p-c1',
              title: 'Fix login redirect',
              replyPreview: '',
              updatedAt: now - 20 * 1000,
              reviewSinceAt: null,
              completedAt: null
            },
            {
              id: 'bot-working-child-2',
              kind: 'chat',
              agent: 'claude',
              rawState: 'working',
              bucket: 'working',
              needsDecision: false,
              activeChildCount: 0,
              waitingForChildren: false,
              parentId: 'bot-working-parent',
              worktreeId: 'wt-web',
              workspace: '前端改版',
              repo: 'web-client',
              paneKey: 'p-c2',
              title: '任务规格：补充侧栏标题宽度预算与前缀清洗单测',
              replyPreview: '',
              updatedAt: now - 15 * 1000,
              reviewSinceAt: null,
              completedAt: null
            },
            {
              id: 'bot-working-leaf',
              kind: 'chat',
              agent: 'claude',
              rawState: 'working',
              bucket: 'working',
              needsDecision: false,
              activeChildCount: 0,
              waitingForChildren: false,
              botName: 'VideoBot',
              taskSummary: 'alpha-video Skill升级',
              taskSummaryFull: '已完成 alpha-video Skill 画面连续性升级',
              worktreeId: 'folder:video',
              workspace: 'VideoBot',
              repo: 'Bots',
              paneKey: 'p-video',
              title: 'VideoBot',
              replyPreview: '',
              updatedAt: now - 30 * 1000,
              reviewSinceAt: null,
              completedAt: null
            },
            {
              id: 'bot-done-1',
              kind: 'chat',
              agent: 'claude',
              rawState: 'done',
              bucket: 'done',
              needsDecision: false,
              activeChildCount: 0,
              waitingForChildren: false,
              botName: 'OpsBot',
              taskSummary: '容器构建缓存巡检',
              taskSummaryFull: '巡检容器构建缓存与磁盘配额并清理旧镜像',
              worktreeId: 'folder:ops',
              workspace: 'OpsBot',
              repo: 'Bots',
              paneKey: 'p-ops',
              title: 'OpsBot',
              replyPreview: '已清理 12 GB 过期缓存。',
              updatedAt: now - 90 * 60 * 1000,
              reviewSinceAt: null,
              completedAt: now - 60 * 60 * 1000
            }
          ],
          counts: { review: 2, working: 4, done: 1 }
        })
    }
  }
})
