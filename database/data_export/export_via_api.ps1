# Full data export WITHOUT the database password.
# Uses only the project URL and the service_role (secret) key, read-only:
#   - every table in the public schema  -> csv\<table>.csv
#   - every user account (no passwords) -> users.csv
#   - every file in every storage bucket -> storage\<bucket>\<folders>\<file>
#   - manifest_tables.csv / manifest_files.csv comparing expected vs exported
#
# Needs, in the same PowerShell window:
#   $env:SRC_URL       e.g. https://abcdefgh.supabase.co
#   $env:SRC_SERVICE   the project's service_role (secret) key
#
# Usage:  powershell -ExecutionPolicy Bypass -File export_via_api.ps1 -OutDir D:\bluonx-export\production

param([Parameter(Mandatory = $true)][string]$OutDir, [int]$PageSize = 1000)

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
foreach ($v in "SRC_URL", "SRC_SERVICE") {
    if (-not (Get-Item "Env:$v" -ErrorAction SilentlyContinue)) { throw "Set `$env:$v first." }
}
$base = $env:SRC_URL.TrimEnd("/")
$key = $env:SRC_SERVICE
$auth = @{ apikey = $key; Authorization = "Bearer $key" }
$utf8 = New-Object System.Text.UTF8Encoding($false)

$csvDir = Join-Path $OutDir "csv"
$storageDir = Join-Path $OutDir "storage"
New-Item -ItemType Directory -Force -Path $csvDir, $storageDir | Out-Null

function Invoke-Api([string]$Uri, [hashtable]$Extra = @{}, [string]$Method = "Get", [string]$Body = $null) {
    $headers = $auth.Clone()
    foreach ($k in $Extra.Keys) { $headers[$k] = $Extra[$k] }
    $params = @{ UseBasicParsing = $true; Uri = $Uri; Headers = $headers; Method = $Method }
    if ($Body) { $params.Body = $utf8.GetBytes($Body); $params.ContentType = "application/json" }
    Invoke-WebRequest @params
}
function Get-Text($resp) { $utf8.GetString($resp.RawContentStream.ToArray()) }
function Get-Json([string]$Uri, [string]$Method = "Get", [string]$Body = $null) {
    Get-Text (Invoke-Api -Uri $Uri -Method $Method -Body $Body) | ConvertFrom-Json
}

# ---------------------------------------------------------------- tables
"Reading the table list..."
$spec = Get-Json "$base/rest/v1/"
$tables = @($spec.definitions.PSObject.Properties.Name | Sort-Object)
"Found $($tables.Count) tables and views"

$tableManifest = @()
foreach ($t in $tables) {
    $file = Join-Path $csvDir "$t.csv"
    if (Test-Path $file) { Remove-Item $file }

    $head = Invoke-Api -Uri "$base/rest/v1/${t}?select=*&limit=1" -Method Head -Extra @{ Prefer = "count=exact" }
    $expected = [long](($head.Headers["Content-Range"] -split "/")[-1])

    $offset = 0; $written = 0; $first = $true; $order = "&order=id"
    while ($true) {
        try {
            $resp = Invoke-Api -Uri "$base/rest/v1/${t}?select=*&limit=$PageSize&offset=$offset$order" -Extra @{ Accept = "text/csv" }
        } catch {
            if ($order -and $first) { $order = ""; continue }   # table has no "id" column
            throw
        }
        $range = $resp.Headers["Content-Range"]
        $n = 0
        if ($range -match '^(\d+)-(\d+)/') { $n = [long]$matches[2] - [long]$matches[1] + 1 }
        $text = Get-Text $resp
        if ($first) {
            if ($text) { [IO.File]::WriteAllText($file, $text.TrimEnd("`r", "`n") + "`n", $utf8) }
            $first = $false
        } elseif ($n -gt 0) {
            $body = $text.Substring($text.IndexOf("`n") + 1)
            [IO.File]::AppendAllText($file, $body.TrimEnd("`r", "`n") + "`n", $utf8)
        }
        $written += $n; $offset += $n
        if ($n -eq 0 -or $written -ge $expected) { break }
    }
    $match = if ($written -eq $expected) { "yes" } else { "NO" }
    "{0,-45} {1,8} rows  match: {2}" -f $t, $written, $match
    $tableManifest += [pscustomobject]@{ table = $t; rows_in_system = $expected; rows_exported = $written; match = $match }
}
$tableManifest | Export-Csv (Join-Path $OutDir "manifest_tables.csv") -NoTypeInformation -Encoding UTF8

# ---------------------------------------------------------------- users
"Exporting user accounts..."
$users = @(); $page = 1
do {
    $res = Get-Json "$base/auth/v1/admin/users?page=$page&per_page=500"
    $batch = @($res.users)
    $users += $batch; $page++
} while ($batch.Count -eq 500)
$users | Select-Object id, email, phone, role, created_at, last_sign_in_at, email_confirmed_at, banned_until,
    @{ n = "app_metadata"; e = { $_.app_metadata | ConvertTo-Json -Compress -Depth 10 } },
    @{ n = "user_metadata"; e = { $_.user_metadata | ConvertTo-Json -Compress -Depth 10 } } |
    Export-Csv (Join-Path $OutDir "users.csv") -NoTypeInformation -Encoding UTF8
"Users exported: $($users.Count)"

# ---------------------------------------------------------------- storage
function Get-StorageFiles([string]$Bucket, [string]$Prefix) {
    $found = @(); $offset = 0
    while ($true) {
        $body = @{ prefix = $Prefix; limit = 1000; offset = $offset; sortBy = @{ column = "name"; order = "asc" } } | ConvertTo-Json -Compress
        # ForEach-Object unrolls the array (Windows PowerShell 5.1 returns "[]" as one empty item)
        $items = @(Get-Json "$base/storage/v1/object/list/$Bucket" -Method Post -Body $body | ForEach-Object { $_ } | Where-Object { $_ -and $_.name })
        foreach ($i in $items) {
            $path = if ($Prefix) { "$Prefix/$($i.name)" } else { $i.name }
            if ($null -eq $i.id) { $found += Get-StorageFiles $Bucket $path }
            elseif ($i.name -ne ".emptyFolderPlaceholder") {
                $size = 0; if ($i.metadata -and $i.metadata.size) { $size = [long]$i.metadata.size }
                $found += [pscustomobject]@{ path = $path; size = $size }
            }
        }
        if ($items.Count -lt 1000) { break }
        $offset += 1000
    }
    $found
}

"Exporting storage files..."
$fileManifest = @(); $failed = @()
foreach ($b in @(Get-Json "$base/storage/v1/bucket" | ForEach-Object { $_ } | Where-Object { $_ -and $_.id })) {
    $files = @(Get-StorageFiles $b.id "")
    $ok = 0; $bytes = 0
    foreach ($f in $files) {
        $encoded = ($f.path -split "/" | ForEach-Object { [uri]::EscapeDataString($_) }) -join "/"
        $local = ($f.path -split "/" | ForEach-Object { $_ -replace '[:*?"<>|]', "_" }) -join "\"
        $dest = Join-Path (Join-Path $storageDir $b.id) $local
        New-Item -ItemType Directory -Force -Path (Split-Path $dest) | Out-Null
        try {
            $headers = $auth.Clone()
            Invoke-WebRequest -UseBasicParsing -Uri "$base/storage/v1/object/authenticated/$($b.id)/$encoded" -Headers $headers -OutFile $dest
            $ok++; $bytes += (Get-Item $dest).Length
        } catch { $failed += "$($b.id)/$($f.path) : $($_.Exception.Message)" }
    }
    $listed = ($files | Measure-Object size -Sum).Sum; if (-not $listed) { $listed = 0 }
    "{0,-30} {1,6} of {2,6} files downloaded" -f $b.id, $ok, $files.Count
    $fileManifest += [pscustomobject]@{ bucket = $b.id; files_in_system = $files.Count; files_exported = $ok; bytes_in_system = $listed; bytes_exported = $bytes }
}
$fileManifest | Export-Csv (Join-Path $OutDir "manifest_files.csv") -NoTypeInformation -Encoding UTF8
if ($failed.Count) { $failed | Out-File -Encoding utf8 (Join-Path $OutDir "FAILED_FILES.txt") }

# ---------------------------------------------------------------- summary
$bad = @($tableManifest | Where-Object { $_.match -ne "yes" })
""
"================ SUMMARY ================"
"Tables exported   : $($tableManifest.Count)"
"Total rows        : $(($tableManifest | Measure-Object rows_exported -Sum).Sum)"
"Tables not match  : $($bad.Count)"
"Users exported    : $($users.Count)"
"Files exported    : $(($fileManifest | Measure-Object files_exported -Sum).Sum) of $(($fileManifest | Measure-Object files_in_system -Sum).Sum)"
"Bytes exported    : $(($fileManifest | Measure-Object bytes_exported -Sum).Sum)"
"Failed files      : $($failed.Count)"
