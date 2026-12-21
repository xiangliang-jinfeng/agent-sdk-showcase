import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import {
  shutdownDaemon,
  startDaemon,
  type AuthOptions,
  type Daemon,
} from '@qoder-ai/qoder-agent-sdk';
import { buildDaemonOptions } from './cli';

export interface SdkServiceStartOptions {
  auth?: AuthOptions;
  pathToQoderCLIExecutable?: string;
}

export interface SdkLifecycleEvent {
  event: 'starting' | 'ready' | 'stopped' | 'failed';
  detail?: string;
}

/**
 * SDK 服务层：进程级 daemon 生命周期 + 按凭据的 daemon 对齐。
 * SDK 契约：daemon 绑定查询的 auth 属于 startDaemon() 配置，options 中禁止覆盖。
 * 因此应用采用「单 daemon + 按所选凭据重启」策略：查询前 ensureDaemon(auth)，
 * 与当前 daemon 的 auth 指纹一致则复用，否则重启（串行化，避免并发重启竞争）。
 */
export class SdkService {
  private daemon: Daemon | null = null;
  private daemonAuthKey: string | null = null;
  private ensureChain: Promise<Daemon | undefined> = Promise.resolve(undefined);

  readonly events = new EventEmitter<{ lifecycle: [SdkLifecycleEvent] }>();

  constructor(
    /** 默认 CLI 可执行文件路径：打包态指向 extraResources 解包出的 resources/_bundled/qodercli。 */
    private readonly defaultCliExecutable: string | undefined = undefined,
  ) {}

  get isReady(): boolean {
    return this.daemon !== null && this.daemon.state === 'ready';
  }

  getDaemon(): Daemon | null {
    return this.daemon;
  }

  /** 确保 daemon 以给定 auth 启动；auth 变更时重启。并发调用串行执行。 */
  ensureDaemon(auth: AuthOptions): Promise<Daemon> {
    const key = this.authKey(auth);
    if (this.daemon && this.daemonAuthKey === key) {
      return Promise.resolve(this.daemon);
    }
    const task = this.ensureChain
      .catch(() => undefined)
      .then(async () => {
        const current = this.daemon;
        if (current && this.daemonAuthKey === key) return current;
        await this.shutdown();
        await this.start({ auth });
        this.daemonAuthKey = key;
        const daemon = this.daemon;
        if (!daemon) throw new Error('daemon 启动失败');
        return daemon;
      });
    this.ensureChain = task.catch(() => undefined);
    return task;
  }

  /** auth 指纹（本地哈希仅用于等价比较，绝不出现在日志/检查器中）。 */
  private authKey(auth: AuthOptions): string {
    return createHash('sha256').update(JSON.stringify(auth)).digest('hex').slice(0, 16);
  }

  async start(options: SdkServiceStartOptions = {}): Promise<void> {
    if (this.daemon) return;

    this.events.emit('lifecycle', { event: 'starting' });
    try {
      const daemon = await startDaemon({
        initializeTimeoutMs: 30_000,
        auth: options.auth,
        ...buildDaemonOptions({
          pathToQoderCLIExecutable:
            options.pathToQoderCLIExecutable ?? this.defaultCliExecutable,
        }),
        // daemon stderr 实时透传，联调排障时能看到 CLI 侧输出
        stderr: (data: string) => {
          console.error('[sdk-demo-app][daemon]', data.trimEnd());
        },
      });

      daemon.onFailure((error) => {
        const message = error.message;
        console.error('[sdk-demo-app] daemon 进程/连接级失败:', message);
        this.events.emit('lifecycle', { event: 'failed', detail: message });
      });

      this.daemon = daemon;
      if (!this.daemonAuthKey) {
        this.daemonAuthKey = options.auth ? this.authKey(options.auth) : 'cli';
      }
      console.log(`[sdk-demo-app] daemon 就绪 (state=${daemon.state})`);
      this.events.emit('lifecycle', { event: 'ready', detail: daemon.state });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.events.emit('lifecycle', { event: 'failed', detail: message });
      throw error;
    }
  }

  async shutdown(): Promise<void> {
    const daemon = this.daemon;
    this.daemon = null;
    this.daemonAuthKey = null;

    if (daemon) {
      await daemon.stop().catch((error: unknown) => {
        console.error('[sdk-demo-app] daemon.stop 失败:', error);
      });
    }
    // 清空 SDK 默认 daemon 槽位，避免残留句柄
    await shutdownDaemon().catch((error: unknown) => {
      console.error('[sdk-demo-app] shutdownDaemon 失败:', error);
    });
    console.log('[sdk-demo-app] daemon 已停止');
    this.events.emit('lifecycle', { event: 'stopped' });
  }
}