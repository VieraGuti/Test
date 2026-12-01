# VIERA CLOUD - Windows companion. No credential capture, no automatic port forwarding.
Add-Type -AssemblyName PresentationFramework,PresentationCore,WindowsBase
[xml]$xaml = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml" Title="VIERA CLOUD | Host" Width="680" Height="630" WindowStartupLocation="CenterScreen" Background="#11121A" Foreground="#E7E1FF" FontFamily="Segoe UI">
 <Grid Margin="28"><Grid.RowDefinitions><RowDefinition Height="Auto"/><RowDefinition Height="Auto"/><RowDefinition Height="Auto"/><RowDefinition Height="*"/></Grid.RowDefinitions>
 <StackPanel><TextBlock FontSize="32" FontWeight="Bold" Text="VIERA CLOUD"/><TextBlock Foreground="#A78BFA" FontSize="13" Text="REMOTE PLAY  /  WINDOWS HOST"/></StackPanel>
 <Border Grid.Row="1" Margin="0,24,0,14" Background="#20212D" CornerRadius="12" Padding="18"><StackPanel><TextBlock Text="ESTADO DEL SERVIDOR" Foreground="#A78BFA"/><TextBlock x:Name="Status" FontSize="24" FontWeight="SemiBold" Margin="0,8,0,10"/><TextBlock Text="Direcciones IPv4 del PC"/><TextBox x:Name="IP" IsReadOnly="True" TextWrapping="Wrap" Background="#11121A" Foreground="#E7E1FF" Margin="0,8,0,0" Padding="8"/></StackPanel></Border>
 <UniformGrid Grid.Row="2" Columns="2" Rows="3"><Button x:Name="Install" Margin="4" Padding="12" Content="Instalar Sunshine"/><Button x:Name="Open" Margin="4" Padding="12" Content="Configurar y vincular PIN"/><Button x:Name="Refresh" Margin="4" Padding="12" Content="Actualizar estado"/><Button x:Name="Copy" Margin="4" Padding="12" Content="Copiar direcciones IP"/><Button x:Name="Vpn" Margin="4" Padding="12" Content="Acceso externo (Tailscale)"/><Button x:Name="Docs" Margin="4" Padding="12" Content="Ayuda oficial"/></UniformGrid>
 <TextBlock Grid.Row="3" Margin="4,20,4,0" TextWrapping="Wrap" Foreground="#B4B5C4" Text="1. Instala Sunshine. 2. Crea tus credenciales en su interfaz local. 3. Abre VIERA CLOUD en Android y selecciona este PC o introduce su IP. 4. Confirma el PIN en Sunshine. No abras los puertos de administración a internet. El PC debe permanecer encendido."/>
 </Grid></Window>
'@
$reader = New-Object System.Xml.XmlNodeReader $xaml
$win = [Windows.Markup.XamlReader]::Load($reader)
function Refresh-Host {
 $svc = Get-Service -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'sunshine' -or $_.DisplayName -match 'sunshine' }
 $proc = Get-Process -Name sunshine -ErrorAction SilentlyContinue
 $win.FindName('Status').Text = if($proc -or ($svc | Where-Object Status -eq Running)){'Sunshine activo'}elseif($svc){'Sunshine instalado / detenido'}else{'Sunshine no detectado'}
 $ips = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object {$_.IPAddress -notmatch '^(127\.|169\.254\.)'} | Select-Object -ExpandProperty IPAddress -Unique)
 $win.FindName('IP').Text = $ips -join '   |   '
}
$win.FindName('Install').Add_Click({
 if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { Start-Process 'https://github.com/LizardByte/Sunshine/releases/latest'; return }
 if ([System.Windows.MessageBox]::Show('Instalar el Sunshine oficial con winget?','VIERA CLOUD','YesNo','Question') -eq 'Yes') {
 Start-Process powershell.exe -ArgumentList '-NoProfile','-NoExit','-Command','winget install --id LizardByte.Sunshine --exact --source winget'
 }
})
$win.FindName('Open').Add_Click({Start-Process 'https://localhost:47990'})
$win.FindName('Refresh').Add_Click({Refresh-Host})
$win.FindName('Copy').Add_Click({[System.Windows.Clipboard]::SetText($win.FindName('IP').Text)})
$win.FindName('Vpn').Add_Click({Start-Process 'https://tailscale.com/download/windows'})
$win.FindName('Docs').Add_Click({Start-Process 'https://docs.lizardbyte.dev/projects/sunshine/latest/'})
Refresh-Host
[void]$win.ShowDialog()
