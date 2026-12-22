$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$files = @(
    '.dockerignore', '.env.example', '.gitattributes', '.gitignore',
    'Dockerfile', 'compose.yaml', 'package.json', 'package-lock.json', 'tsconfig.json', 'README.md',
    'assets/fallback.jpg', 'assets/rameev.png', 'assets/welcome.gif', 'assets/winter.webp',
    'bot/dialog.ts', 'bot/main.ts', 'bot/moderation.ts', 'bot/telegram.ts',
    'server/config.ts', 'server/demo.ts', 'server/errors.ts', 'server/images.ts',
    'server/db/exchange.ts', 'server/db/schema.sql', 'shared/contracts.ts',
    'scripts/animation.ts', 'scripts/cleanup.ts', 'scripts/demo.ts', 'scripts/export-source.ps1',
    'tests/exchange.test.ts', 'tests/docker.ps1', 'tests/persistence.ts',
    'docs/ORGANIZER.md', 'docs/TRANSFER.md', 'docs/DATABASE.md', 'docs/GUIDE.html',
    'docs/moderator.png', 'scripts/preview.ts', 'assets/standard.svg', 'scripts/private-test.ts'
)
$dest = Join-Path $root 'transfer'
New-Item -Path $dest -ItemType Directory -Force | Out-Null
$path = Join-Path $dest ('Secret-Mail-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.zip')
$archive = [System.IO.Compression.ZipFile]::Open($path, [System.IO.Compression.ZipArchiveMode]::Create)
try {
    foreach ($file in $files) {
        $item = Get-Item -LiteralPath (Join-Path $root $file) -Force
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Link refused: $file" }
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $item.FullName, $file) | Out-Null
    }
} finally { $archive.Dispose() }
Get-FileHash -LiteralPath $path -Algorithm SHA256 | Format-List Path,Hash
