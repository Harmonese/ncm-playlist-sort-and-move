export class CliError extends Error {
  constructor(message, kind = 'invalid_arguments', exitCode = 2) {
    super(message);
    this.name = 'CliError';
    this.kind = kind;
    this.exitCode = exitCode;
  }
}
export const authRequired = () => new CliError('登录态不可用，请在终端运行 ncm-playlist auth login', 'auth_required', 3);
export function publicError(error) {
  if (error instanceof CliError) return { status: error.kind, message: error.message };
  // Never expose transport bodies, cookies, request URLs or child-process output.
  const known = { cancelled: '请求已取消', timeout: '请求超时', network: '网络连接失败',
    http: '远端 HTTP 请求失败', api: '网易云接口拒绝请求', format: '接口返回格式不正确', access: '接口访问被拒绝' };
  return { status: error.kind || 'runtime_error', message: known[error.kind] || '操作失败；请检查网络、登录状态和本机环境' };
}
