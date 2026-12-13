# Explicit live check only. Never run this script in CI or on a timer.
[CmdletBinding(SupportsShouldProcess, ConfirmImpact='High')]
param()
$ErrorActionPreference = 'Stop'
$model = 'opencode/deepseek-v4.1-flash-free'
$prompt = 'Reply only with YATAM_OK'
if (!$PSCmdlet.ShouldProcess($model,"Send one isolated test: $prompt")) { return }
$binary = (Resolve-Path (Join-Path $PSScriptRoot '..\connect\YatamConnect.exe')).Path
$type = [Reflection.Assembly]::LoadFile($binary).GetType('Connect', $true)
$flags = [Reflection.BindingFlags]'Static,NonPublic'
if ($type.GetField('OpenModel',$flags).GetRawConstantValue() -cne $model) { throw 'Unexpected model. Check cancelled.' }
$null = $type.GetMethod('CheckOpenCode',$flags).Invoke($null,$null).GetAwaiter().GetResult()
$answer = $type.GetMethod('Run',$flags).Invoke($null,@($prompt,$false,$true)).GetAwaiter().GetResult()
if ($answer.Trim() -cne 'YATAM_OK') { throw 'Unexpected test response.' }
Write-Output 'Verified YATAM_OK'
