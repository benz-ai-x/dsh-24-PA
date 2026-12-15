// F22 end-to-end: wiki-node note landing with the same boundaries as f01
// (real Loader/Host/sessions, isolated ledger, stubbed Feishu side,
// scripted model). Pins the F22 contract only: docs +create receives the
// wiki node token as --parent-token when wikiNodeToken is set, falls back to
// folderToken when it is not, and connection.check gains the wiki resource
// row. Handwriting shares the same parent-token selection and is covered by
// the on-device acceptance (T16), not re-run here.
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { startFeishuSuite } from '../helpers/feishu-suite.mjs';

let suite, host, writeScript, inject;

const ownerEvent = (eventId, text) => ({ eventId, senderOpenId: 'ou_test_owner', appId: 'cli_test_app', text });

const memoScript = (keyword, topic) => ({
  mode: 'dispatch',
  delegate: { worker: 'memo', title: `记录${topic}`, instruction: `记录：${keyword}` },
  leadReply: '已安排备忘整理，完成后回报。',
  workerAction: { action: 'memo_save', topic, content: keyword, source: '主人飞书委托' },
  workerReply: '备忘已保存为飞书文档并回读确认。',
});

const runMemo = async (eventId, keyword, topic) => {
  await inject(ownerEvent(eventId, `记一下：${keyword}`));
  return host.waitUntil(
    s => {
      const item = (s.work ?? []).find(w => w.role === 'memo' && w.title === `记录${topic}`);
      return item && item.status === 'completed';
    },
    { timeoutMs: 180_000, label: `备忘完成（${topic}）` },
  );
};

const stubDocs = async () =>
  (await readFile(`${suite.stubStatePath}.docs.jsonl`, 'utf8')).split('\n').filter(Boolean).map(l => JSON.parse(l));

beforeAll(async () => {
  suite = await startFeishuSuite('f22', {
    wikiNodeToken: 'wikinode_test', memoScript: memoScript('知识库落库的第一条备忘', '知识库备忘'),
  });
  ({ host, writeScript, inject } = suite);
}, 600_000);

afterAll(() => suite?.close());

describe('F22 飞书知识库笔记落库（wiki 优先、folder 回退）', () => {
  it('插件就绪且工作区以 wikiNodeToken 生效', async () => {
    const snap = await host.waitUntil(
      s => !!s.workspace && s.transport?.connected === true,
      { label: '插件就绪' },
    );
    expect(snap.workspace.config.wikiNodeToken).toBe('wikinode_test');
  });

  it('配置 wikiNodeToken 后备忘文档以知识库节点为父级创建', async () => {
    await runMemo('evt-f22-memo-1', '知识库落库的第一条备忘', '知识库备忘');
    const docs = await stubDocs();
    expect(docs).toHaveLength(1);
    expect(docs[0].content).toContain('知识库落库的第一条备忘');
    // 核心：docs +create 的 --parent-token 是知识库节点 token，不是 folderToken。
    expect(docs[0].parentToken).toBe('wikinode_test');
  });

  it('connection.check 新增「知识库」资源行：已配置走 node-get 只读探测', async () => {
    const check = await host.api('action', { type: 'connection.check' });
    const byId = Object.fromEntries(check.resources.map(r => [r.id, r]));
    expect(byId.folder.state).toBe('ok');
    expect(byId.wiki).toBeTruthy();
    expect(byId.wiki.state).toBe('ok');
    // 探测确实落在 wiki 域（stub 调用记录可证）。
    const calls = (await readFile(`${suite.stubStatePath}.calls.jsonl`, 'utf8')).split('\n').filter(Boolean).map(l => JSON.parse(l));
    expect(calls.some(c => c.args.includes('wiki') && c.args.includes('+node-get') && c.args.includes('wikinode_test'))).toBe(true);
  });

  it('移除 wikiNodeToken 重载后回退 folderToken，行为与存量一致', async () => {
    await suite.writeConfig({});
    await host.api('action', { type: 'workspace.reload' });
    const snap = await host.api('snapshot');
    expect(snap.workspace.config.wikiNodeToken).toBe('');

    await writeScript(memoScript('回退到目录的第二条备忘', '回退备忘'));
    await runMemo('evt-f22-memo-2', '回退到目录的第二条备忘', '回退备忘');
    const docs = await stubDocs();
    expect(docs).toHaveLength(2);
    expect(docs[1].parentToken).toBe('fld_test');

    // 未配置的知识库行是 missing（可选回退），不显示为通过。
    const check = await host.api('action', { type: 'connection.check' });
    const wiki = check.resources.find(r => r.id === 'wiki');
    expect(wiki.state).toBe('missing');
    expect(wiki.message).toContain('可选');
    expect(check.nextSteps.join('')).not.toContain('wikiNodeToken');
  });
});
