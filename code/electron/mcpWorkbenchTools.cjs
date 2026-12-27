const preview = {
  previewOnly: { type: 'boolean', default: true },
  previewToken: { type: 'string', description: 'Pass the one-use token returned by the preview without changes.' },
}
const tools = [
  {
    name: 'assemble_workbench_rough_cut',
    description: 'Preview the storyboard’s selected takes on the current sequence, or append the confirmed rough cut as one undoable batch. Short takes require an explicit gap or shorten choice. Apply the returned payload unchanged.',
    inputSchema: { type: 'object', properties: {
      ...preview, choices: { type: 'object', additionalProperties: { type: 'string', enum: ['gap', 'shorten'] } },
    }, additionalProperties: false },
  },
  {
    name: 'export_workbench_package',
    description: 'Preview or start the VelAgent delivery package for the current sequence. It contains an H.264 master, visible live captions as SRT, WAV track stems and a version manifest. Apply the preview payload and poll get_workbench_delivery_status.',
    inputSchema: { type: 'object', properties: preview, additionalProperties: false },
  },
  {
    name: 'get_workbench_delivery_status',
    description: 'Inspect a VelAgent workbench delivery package job started in the current desktop session.',
    inputSchema: { type: 'object', properties: { jobId: { type: 'string' } }, required: ['jobId'], additionalProperties: false },
  },
]
module.exports = { tools, writableTools: tools.slice(0, 2).map(tool => tool.name) }
