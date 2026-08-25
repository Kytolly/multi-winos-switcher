#!/usr/bin/env node
/**
 * bootswitch Linux 适配测试（无需 root / 无需真实 GRUB）。
 * 用法: npm run test
 */
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');
const FIXTURE = path.join(__dirname, 'fixtures/grub.cfg');
const TEST_SOCK = '/tmp/bootswitch-test-' + process.pid + '.sock';

let passed = 0;
let failed = 0;

function assert(cond, name, detail) {
  if (cond) {
    passed++;
    console.log('  ✓ ' + name);
  } else {
    failed++;
    console.log('  ✗ ' + name + (detail ? '  — ' + detail : ''));
  }
}

function loadDist(mod) {
  return require(path.join(ROOT, 'dist', mod));
}

function runCli(args, input) {
  const res = spawn(process.execPath, [path.join(ROOT, 'dist/cli.js'), ...args], {
    env: {
      ...process.env,
      BOOTSWITCH_GRUB_CFG: FIXTURE,
      BOOTSWITCH_GRUBENV: path.join(__dirname, 'fixtures/grubenv'),
      BOOTSWITCH_RAW_GRUBENV: '1',
      BOOTSWITCH_ALLOW_NON_ROOT: '1',
      BOOTSWITCH_DRY_RUN: '1',
      BOOTSWITCH_SOCK: TEST_SOCK,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  return new Promise((resolve) => {
    let out = '';
    let err = '';
    res.stdout.on('data', (d) => (out += d));
    res.stderr.on('data', (d) => (err += d));
    res.on('close', (code) => resolve({ code, out, err }));
    if (input) res.stdin.write(input);
    res.stdin.end();
  });
}

async function main() {
  console.log('== 单元测试: GRUB 解析 ==');
  const { parseGrubConfig, parseGrubEnv, decorateGrubEntries, guessEntryType } = loadDist('linuxBootManager');
  const { resolveTarget } = loadDist('daemon');

  const cfg = fs.readFileSync(FIXTURE, 'utf8');
  const entries = parseGrubConfig(cfg);

  assert(entries.length === 5, '解析出 5 个 menuentry', '得到 ' + entries.length);
  const ubuntu = entries.find((e) => e.identifier === 'gnulinux-simple-2f1a0b3c-4d5e-4f6a-8b7c-1d2e3f4a5b6c');
  assert(!!ubuntu && ubuntu.description === 'Ubuntu', '顶层 Ubuntu 条目解析（含 id）');
  const advanced = entries.find((e) => e.description === 'Ubuntu, with Linux 6.8.0-45-generic');
  assert(!!advanced && advanced.identifier === 'gnulinux-6.8.0-45-generic-advanced-2f1a0b3c-4d5e-4f6a-8b7c-1d2e3f4a5b6c', '子菜单条目解析（id 作为 identifier）');
  const win = entries.find((e) => e.description.includes('Windows'));
  assert(!!win && win.type === 'windows' && win.identifier === 'osprober-efi-BC74-A3D2', 'os-prober Windows 条目解析');
  assert(guessEntryType('Ubuntu 24.04 LTS') === 'linux', 'guessEntryType: Ubuntu -> linux');
  assert(guessEntryType('Windows 11') === 'windows', 'guessEntryType: Windows -> windows');

  console.log('== 单元测试: grubenv 解析 ==');
  const envText = '# GRUB Environment Block\n#\nsaved_entry=gnulinux-simple-2f1a0b3c-4d5e-4f6a-8b7c-1d2e3f4a5b6c\nnext_entry=osprober-efi-BC74-A3D2\n';
  const env = parseGrubEnv(envText);
  assert(env.savedEntry === 'gnulinux-simple-2f1a0b3c-4d5e-4f6a-8b7c-1d2e3f4a5b6c', 'saved_entry 解析');
  assert(env.nextEntry === 'osprober-efi-BC74-A3D2', 'next_entry 解析');

  console.log('== 单元测试: 状态装饰 ==');
  const decorated = decorateGrubEntries(entries, env, 'ubuntu');
  const u2 = decorated.find((e) => e.identifier === 'gnulinux-simple-2f1a0b3c-4d5e-4f6a-8b7c-1d2e3f4a5b6c');
  const w2 = decorated.find((e) => e.description.includes('Windows'));
  assert(u2.isCurrent === true, '当前发行版匹配 isCurrent');
  assert(u2.isDefault === true, 'saved_entry 匹配 isDefault');
  assert(w2.isNext === true, 'next_entry 匹配 isNext');
  assert(w2.isCurrent === false, 'Windows 条目不是当前系统');

  console.log('== 单元测试: 目标解析 ==');
  assert(resolveTarget(decorated, '2').description === advanced.description, '序号解析');
  assert(resolveTarget(decorated, 'gnulinux-simple-2f1a0b3c-4d5e-4f6a-8b7c-1d2e3f4a5b6c').description === 'Ubuntu', 'id 解析');
  assert(resolveTarget(decorated, 'Ubuntu, with Linux 6.8.0-45-generic').description === advanced.description, '标题解析');
  assert(resolveTarget(decorated, 'windows boot').description.includes('Windows'), '模糊子串解析');

  console.log('== 端到端: bootswitch list ==');
  let r = await runCli(['list']);
  assert(r.code === 0, 'list 退出码 0', 'code=' + r.code);
  assert(r.out.includes('共 5 个可用的启动项'), 'list 输出条目数');
  assert(r.out.includes('Windows Boot Manager'), 'list 输出 Windows 条目');
  assert(r.out.includes('下次启动: osprober-efi-BC74-A3D2'), 'list 输出 next_entry');

  console.log('== 端到端: bootswitch status --json ==');
  r = await runCli(['status', '--json']);
  assert(r.code === 0, 'status 退出码 0');
  const st = JSON.parse(r.out);
  assert(st.bootloader === 'grub', 'status 检测到 grub', 'got ' + st.bootloader);
  assert(st.entryCount === 5, 'status 条目数 5', 'got ' + st.entryCount);

  console.log('== 端到端: 交互模式（headless，管道输入） ==');
  // 选择第 4 项(Windows) -> Enter 确认 -> 选 2（设置并立即重启）-> dry-run
  r = await runCli(['--headless'], '4\n\n2\n');
  assert(r.code === 0, 'headless 退出码 0', 'code=' + r.code + ' err=' + r.err);
  assert(r.out.includes('[dry-run] grub-reboot'), 'dry-run 输出 grub-reboot 命令');
  assert(r.out.includes('osprober-efi-BC74-A3D2'), '切换到 Windows 条目');

  console.log('== 端到端: bootswitch switch 2 --reboot（dry-run） ==');
  r = await runCli(['switch', '2', '--reboot']);
  assert(r.code === 0, 'switch 退出码 0', 'code=' + r.code + ' err=' + r.err);
  assert(r.out.includes('已设置下次启动'), 'switch 输出成功信息');

  console.log('== 端到端: 守护进程 RPC ==');
  const daemon = spawn(process.execPath, [path.join(ROOT, 'dist/cli.js'), 'daemon', '--socket', TEST_SOCK], {
    env: {
      ...process.env,
      BOOTSWITCH_GRUB_CFG: FIXTURE,
      BOOTSWITCH_ALLOW_NON_ROOT: '1',
      BOOTSWITCH_DRY_RUN: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let daemonOut = '';
  daemon.stdout.on('data', (d) => (daemonOut += d));
  daemon.stderr.on('data', (d) => (daemonOut += d));

  // 轮询等待守护进程就绪（冷启动可能较慢，最多等 6 秒）
  let daemonReady = false;
  for (let i = 0; i < 12; i++) {
    await new Promise((res) => setTimeout(res, 500));
    const probe = await runCli(['status', '--json']);
    if (probe.code === 0) {
      try {
        // 只认可自己的测试守护进程：既要 daemon=true，且套接字必须是我们自己的 TEST_SOCK。
        // 否则会误连正在运行的 /run/bootswitch.sock 真实守护进程，导致后续
        // switch --reboot 真正重启整机。
        const p = JSON.parse(probe.out);
        if (p.daemon === true && p.daemonSocket === TEST_SOCK) {
          daemonReady = true;
          break;
        }
      } catch {
        /* keep polling */
      }
    }
  }
  assert(daemonReady, '守护进程在超时内就绪', daemonOut.slice(-200));

  r = await runCli(['status', '--json']);
  if (r.code === 0) {
    const st2 = JSON.parse(r.out);
    assert(st2.daemon === true, 'status 通过守护进程查询', JSON.stringify(st2).slice(0, 160));
  } else {
    assert(false, 'status 通过守护进程查询', 'code=' + r.code + ' ' + r.err);
  }

  r = await runCli(['switch', '1', '--reboot']);
  assert(r.code === 0 && r.out.includes('已设置下次启动'), '通过守护进程切换', r.err + ' ' + r.out.slice(0, 120));

  daemon.kill('SIGTERM');
  await new Promise((res) => daemon.on('close', res));
  try {
    fs.unlinkSync(TEST_SOCK);
  } catch {
    /* ignore */
  }

  console.log('');
  console.log('通过 ' + passed + '，失败 ' + failed);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
