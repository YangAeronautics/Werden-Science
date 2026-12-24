import type { TopicExportOptions, WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { ResourceError } from './resources.ts'

export async function exportTopic(ws: WerdenWorkspaceService, topicId: string, verb: string, body?: Record<string, unknown>) {
  if (verb !== 'POST') throw new ResourceError(405, 'METHOD_NOT_ALLOWED', '课题导出需要 POST')
  let options: TopicExportOptions | undefined
  if (body && body.layout !== undefined) {
    if (body.layout !== 'flat' && body.layout !== 'medical-01-08') {
      throw new ResourceError(400, 'INVALID_ARGS', 'layout 仅支持 flat 或 medical-01-08')
    }
    options = { layout: body.layout }
  }
  return ws.exportTopicDeliverables(topicId, options)
}
