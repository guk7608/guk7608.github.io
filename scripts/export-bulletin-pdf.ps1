# 주보 hwpx를 한글(COM)로 열어 PDF로 저장한다. sync-bulletin.js가 hwpx가 PDF보다 새로울 때 부른다.
# 사용법: powershell -NoProfile -ExecutionPolicy Bypass -File export-bulletin-pdf.ps1 -Hwpx 입력.hwpx -Pdf 출력.pdf
param([Parameter(Mandatory)][string]$Hwpx, [Parameter(Mandatory)][string]$Pdf)
$job = Start-Job -ScriptBlock {
    param($in, $out)
    $h = New-Object -ComObject HWPFrame.HwpObject
    try { $h.XHwpWindows.Item(0).Visible = $false } catch {}
    $h.RegisterModule('FilePathCheckDLL', 'FilePathCheckerModule') | Out-Null
    $ok = $h.Open($in, 'HWPX', 'forceopen:true')
    $sv = $h.SaveAs($out, 'PDF', '')
    $h.Quit()
    "open=$ok pdf=$sv"
} -ArgumentList $Hwpx, $Pdf
if (Wait-Job $job -Timeout 240) { Receive-Job $job } else { Stop-Job $job; Write-Output 'timeout'; exit 1 }
