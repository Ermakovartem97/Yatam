[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidatePattern('^[0-9A-Fa-f]{40}$')][string]$Thumbprint,
    [Parameter(Mandatory)][uri]$TimestampServer
)
$ErrorActionPreference = 'Stop'
if ($TimestampServer.Scheme -notin 'http','https') { throw 'Expected an HTTP(S) timestamp server.' }
$cert = Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert |
    Where-Object { $_.Thumbprint -eq $Thumbprint -and $_.HasPrivateKey }
if (!$cert -or !$cert.Verify()) { throw 'A trusted, valid code signing certificate with a private key is required.' }
$tool = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\signtool.exe" |
    Sort-Object { [version]$_.Directory.Parent.Name } -Descending | Select-Object -First 1
if (!$tool) { throw 'Install Windows SDK SignTool.' }

# Build in a fresh directory. A failed check must never replace a previous release.
$root = Join-Path $PSScriptRoot '..\dist'
$build = New-Item -ItemType Directory -Path (Join-Path $root ("signing-" + [guid]::NewGuid()))
foreach ($source in 'build.cmd','Windows.cs','Startup.cs','Setup.cs') {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $source) -Destination $build.FullName
}
function Build-SignedBinary($stage, $file) {
    & (Join-Path $build.FullName 'build.cmd') $stage
    if ($LASTEXITCODE) { throw "Compilation failed: $stage" }
    $path = Join-Path $build.FullName $file
    & $tool.FullName sign /sha1 $Thumbprint /fd SHA256 /tr $TimestampServer.AbsoluteUri /td SHA256 $path
    if ($LASTEXITCODE) { throw "Signing failed: $file" }
    & $tool.FullName verify /pa /tw $path
    if ($LASTEXITCODE) { throw "Signature verification failed: $file" }
    $signature = Get-AuthenticodeSignature -LiteralPath $path
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Thumbprint -ne $Thumbprint -or !$signature.TimeStamperCertificate) {
        throw "Unexpected publisher or missing timestamp: $file"
    }
}
Build-SignedBinary client YatamConnect.exe
Build-SignedBinary setup YatamConnectSetup.exe
$client = Join-Path $build.FullName 'YatamConnect.exe'
$setup = Join-Path $build.FullName 'YatamConnectSetup.exe'
$stream = [Reflection.Assembly]::Load([IO.File]::ReadAllBytes($setup)).GetManifestResourceStream('Client')
try {
    if ((Get-FileHash -InputStream $stream).Hash -ne (Get-FileHash $client).Hash) { throw 'Embedded client mismatch.' }
} finally { $stream.Dispose() }
Get-FileHash -LiteralPath $client,$setup | Format-List Path,Hash
