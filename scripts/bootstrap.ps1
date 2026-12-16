# 拉取第三方源码到 vendor/，锁定到本仓库验证过的 commit。
# 用法：pwsh -File scripts/bootstrap.ps1
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$deps = @(
  @{
    Name   = 'PathOfBuilding-PoE2'
    Url    = 'https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2.git'
    Commit = '3d6df1a6600976d50131baa5698e606f31e51db5'
    Note   = 'PoB2 计算内核 / 天赋树 / 基础物品'
  },
  @{
    Name   = 'poe2-build-forge'
    Url    = 'https://github.com/chesler410/poe2-build-forge.git'
    Commit = '689b38b714d91d89f4b73ff818b14d047ffd78c8'
    Note   = '官方 .build 文件映射与 schema 校验'
  }
)

New-Item -ItemType Directory -Force -Path (Join-Path $root 'vendor') | Out-Null

foreach ($dep in $deps) {
  $dest = Join-Path $root ('vendor/' + $dep.Name)
  if (Test-Path (Join-Path $dest '.git')) {
    Write-Host "[bootstrap] $($dep.Name) 已存在，切换到 $($dep.Commit)"
    git -C $dest fetch origin +refs/heads/*:refs/remotes/origin/* --tags
  } else {
    Write-Host "[bootstrap] 克隆 $($dep.Name) <- $($dep.Url)"
    git clone $dep.Url $dest
  }
  git -C $dest checkout $dep.Commit
  Write-Host "[bootstrap] $($dep.Name) @ $($dep.Commit) 就绪（$($dep.Note)）"
}

Write-Host ''
Write-Host '[bootstrap] vendor/ 准备完成。'
Write-Host '下一步：'
Write-Host '  1) 把 LuaJIT 2.1 放到 tools/luajit/（或用 POB_LUAJIT_BIN 指向已有二进制）'
Write-Host '  2) pnpm install && pnpm build:forge && pnpm sync-data'
