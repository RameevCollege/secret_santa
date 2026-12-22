$ErrorActionPreference = 'Stop'
$testName = 'secret-mail-check-' + [Guid]::NewGuid().ToString('N')
Push-Location (Join-Path $PSScriptRoot '..')
try {
    docker build --tag $testName .
    if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
    docker volume create $testName
    if ($LASTEXITCODE -ne 0) { throw 'Volume creation failed' }
    try {
        docker run --rm --network none --read-only --volume "${testName}:/app/data" $testName node tests/persistence.ts write
        if ($LASTEXITCODE -ne 0) { throw 'Write failed' }
        docker build --tag $testName .
        if ($LASTEXITCODE -ne 0) { throw 'Rebuild failed' }
        docker run --rm --network none --read-only --volume "${testName}:/app/data" $testName node tests/persistence.ts read
        if ($LASTEXITCODE -ne 0) { throw 'Read failed' }
    } finally {
        docker volume rm $testName
        docker image rm $testName
    }
} finally { Pop-Location }
