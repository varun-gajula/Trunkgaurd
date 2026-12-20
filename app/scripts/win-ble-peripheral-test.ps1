param(
  [string]$FixturePath = "$PSScriptRoot\test-fixtures\recorded_belt_packets.txt",
  [string]$ControlFile = "$env:TEMP\tg_ble_phase.txt",
  [int]$MaxRunSeconds = 240
)

Add-Type -AssemblyName System.Runtime.WindowsRuntime

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await-WinRtOp($WinRtTask, $ResultType) {
  $netTask = $asTaskGeneric.MakeGenericMethod($ResultType).Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  return $netTask.Result
}

$gspType = [Windows.Devices.Bluetooth.GenericAttributeProfile.GattServiceProvider, Windows.Devices.Bluetooth, ContentType = WindowsRuntime]
$glcType = [Windows.Devices.Bluetooth.GenericAttributeProfile.GattLocalCharacteristic, Windows.Devices.Bluetooth, ContentType = WindowsRuntime]
$null = [Windows.Devices.Bluetooth.GenericAttributeProfile.GattLocalCharacteristicParameters, Windows.Devices.Bluetooth, ContentType = WindowsRuntime]
$null = [Windows.Devices.Bluetooth.GenericAttributeProfile.GattCharacteristicProperties, Windows.Devices.Bluetooth, ContentType = WindowsRuntime]
$null = [Windows.Devices.Bluetooth.GenericAttributeProfile.GattProtectionLevel, Windows.Devices.Bluetooth, ContentType = WindowsRuntime]
$null = [Windows.Devices.Bluetooth.GenericAttributeProfile.GattServiceProviderAdvertisingParameters, Windows.Devices.Bluetooth, ContentType = WindowsRuntime]
$null = [Windows.Devices.Bluetooth.GenericAttributeProfile.GattServiceProviderResult, Windows.Devices.Bluetooth, ContentType = WindowsRuntime]
$null = [Windows.Devices.Bluetooth.GenericAttributeProfile.GattLocalCharacteristicResult, Windows.Devices.Bluetooth, ContentType = WindowsRuntime]
$null = [Windows.Devices.Bluetooth.GenericAttributeProfile.GattClientNotificationResult, Windows.Devices.Bluetooth, ContentType = WindowsRuntime]
$null = [Windows.Devices.Bluetooth.GenericAttributeProfile.GattWriteRequest, Windows.Devices.Bluetooth, ContentType = WindowsRuntime]
$ibufType = [Windows.Storage.Streams.IBuffer, Windows.Storage.Streams, ContentType = WindowsRuntime]
$cbType = [Windows.Security.Cryptography.CryptographicBuffer, Windows.Security.Cryptography, ContentType = WindowsRuntime]
$encType = [Windows.Security.Cryptography.BinaryStringEncoding, Windows.Security.Cryptography, ContentType = WindowsRuntime]
$utf8Enc = $encType::Utf8
$null = [Windows.Foundation.IAsyncOperation`1, Windows, ContentType = WindowsRuntime]

$notifyMethod = $glcType.GetMethod('NotifyValueAsync', [type[]]@($ibufType))
$convMethod = $cbType.GetMethod('ConvertBinaryToString', [type[]]@($encType, $ibufType))

$nusUuid = [Guid]::new('6E400001-B5A3-F393-E0A9-E50E24DCCA9E')
$txUuid = [Guid]::new('6E400003-B5A3-F393-E0A9-E50E24DCCA9E')
$rxUuid = [Guid]::new('6E400002-B5A3-F393-E0A9-E50E24DCCA9E')

$providerResult = Await-WinRtOp ($gspType::CreateAsync($nusUuid)) ([Windows.Devices.Bluetooth.GenericAttributeProfile.GattServiceProviderResult])
if ($providerResult.Error -ne [Windows.Devices.Bluetooth.BluetoothError]::Success) {
  throw "Failed to create GattServiceProvider: $($providerResult.Error)"
}
$provider = $providerResult.ServiceProvider

$txParams = [Windows.Devices.Bluetooth.GenericAttributeProfile.GattLocalCharacteristicParameters]::new()
$txParams.CharacteristicProperties = [Windows.Devices.Bluetooth.GenericAttributeProfile.GattCharacteristicProperties]::Notify
$txParams.ReadProtectionLevel = [Windows.Devices.Bluetooth.GenericAttributeProfile.GattProtectionLevel]::Plain
$txRes = Await-WinRtOp ($provider.Service.CreateCharacteristicAsync($txUuid, $txParams)) ([Windows.Devices.Bluetooth.GenericAttributeProfile.GattLocalCharacteristicResult])
$txChar = $txRes.Characteristic

$rxParams = [Windows.Devices.Bluetooth.GenericAttributeProfile.GattLocalCharacteristicParameters]::new()
$rxParams.CharacteristicProperties = ([Windows.Devices.Bluetooth.GenericAttributeProfile.GattCharacteristicProperties]::Write -bor [Windows.Devices.Bluetooth.GenericAttributeProfile.GattCharacteristicProperties]::WriteWithoutResponse)
$rxParams.WriteProtectionLevel = [Windows.Devices.Bluetooth.GenericAttributeProfile.GattProtectionLevel]::Plain
$rxRes = Await-WinRtOp ($provider.Service.CreateCharacteristicAsync($rxUuid, $rxParams)) ([Windows.Devices.Bluetooth.GenericAttributeProfile.GattLocalCharacteristicResult])
$rxChar = $rxRes.Characteristic

$script:lastRxCmd = ''
$rxChar.add_WriteRequested({
  param($sender, $args)
  $deferral = $args.GetDeferral()
  try {
    $req = Await-WinRtOp ($args.GetRequestAsync()) ([Windows.Devices.Bluetooth.GenericAttributeProfile.GattWriteRequest])
    if ($req -ne $null -and $req.Value -ne $null) {
      $text = $convMethod.Invoke($null, @($utf8Enc, $req.Value)).Trim()
      $script:lastRxCmd = $text
      Write-Output "[WinBLE] RX_CMD=$text"
      if ($req.Option -eq [Windows.Devices.Bluetooth.GenericAttributeProfile.GattWriteOption]::WriteWithResponse) {
        $req.Respond()
      }
    }
  } finally {
    $deferral.Complete()
  }
})

function Send-NusLine([string]$line) {
  $payload = [System.Text.Encoding]::UTF8.GetBytes($line + "`n")
  for ($offset = 0; $offset -lt $payload.Length; $offset += 20) {
    $len = [Math]::Min(20, $payload.Length - $offset)
    $chunk = New-Object byte[] $len
    [Array]::Copy($payload, $offset, $chunk, 0, $len)
    $buf = $cbType::CreateFromByteArray($chunk)
    $op = $notifyMethod.Invoke($txChar, @($buf))
    $null = Await-WinRtOp $op ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Bluetooth.GenericAttributeProfile.GattClientNotificationResult]])
    Start-Sleep -Milliseconds 25
  }
}

$advParams = [Windows.Devices.Bluetooth.GenericAttributeProfile.GattServiceProviderAdvertisingParameters]::new()
$advParams.IsDiscoverable = $true
$advParams.IsConnectable = $true
$provider.StartAdvertising($advParams)
Write-Output "[WinBLE] ADVERTISING_READY"

$lines = Get-Content -Path $FixturePath | Where-Object { $_.Trim().Length -gt 0 }
$sentBanner = $false
$lastPhase = ''
$deadline = (Get-Date).AddSeconds($MaxRunSeconds)

try {
  while ((Get-Date) -lt $deadline) {
    $phase = if (Test-Path $ControlFile) { (Get-Content -Path $ControlFile -Raw).Trim() } else { 'stage0' }
    if ($phase -eq 'stop') { break }

    if ($txChar.SubscribedClients.Count -lt 1) {
      Start-Sleep -Milliseconds 250
      continue
    }

    if (-not $sentBanner) {
      Write-Output "[WinBLE] CLIENT_SUBSCRIBED"
      Send-NusLine $lines[0]
      Send-NusLine $lines[1]
      $sentBanner = $true
    }

    if ($phase -ne $lastPhase) {
      Write-Output "[WinBLE] PHASE=$phase"
      $lastPhase = $phase
      if ($phase -eq 'cal_stage3') {
        Send-NusLine $lines[3]
        Start-Sleep -Milliseconds 250
        Send-NusLine $lines[4]
        Start-Sleep -Milliseconds 250
      } elseif ($phase -eq 'cal_accept_up') {
        Send-NusLine $lines[8]
        Start-Sleep -Milliseconds 250
        Send-NusLine $lines[10]
        Start-Sleep -Milliseconds 250
        Send-NusLine $lines[12]
        Start-Sleep -Milliseconds 250
        Send-NusLine $lines[13]
      } elseif ($phase -eq 'bad_checksum') {
        Send-NusLine $lines[20]
        Write-Output "[WinBLE] SENT_BAD_CHECKSUM"
      }
    }

    switch ($phase) {
      'stage0'            { Send-NusLine $lines[2] }
      'cal_stage3'        { Send-NusLine $lines[5] }
      'cal_reject'        { Send-NusLine $lines[7] }
      'cal_accept_up'     { Send-NusLine $lines[15] }
      'tgs_fwd'           { Send-NusLine $lines[16] }
      'tgs_sensor_problem'{ Send-NusLine $lines[19] }
      'bad_checksum'      { Send-NusLine $lines[15] }
      default             { Send-NusLine $lines[2] }
    }

    Start-Sleep -Milliseconds 900
  }
} finally {
  $provider.StopAdvertising()
  Write-Output "[WinBLE] STOPPED"
}
