# dsh-auto helper: parse one PowerShell command (read from stdin) with PowerShell's own parser and print
# what it contains as JSON. It never runs the command. Used by dsh-auto.mjs.
$ErrorActionPreference = 'Stop'
$src = [Console]::In.ReadToEnd()
$tokens = $null
$errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseInput($src, [ref]$tokens, [ref]$errors)
$L = 'System.Management.Automation.Language'

function ConvertTo-ArgText($e) {
  if ($e -is "$L.StringConstantExpressionAst") { return $e.Value }
  if ($e -is "$L.ExpandableStringExpressionAst") { return $e.Value }
  if ($e -is "$L.CommandParameterAst") {
    $text = '-' + $e.ParameterName
    if ($null -ne $e.Argument -and $e.Argument -is "$L.StringConstantExpressionAst") { $text += ':' + $e.Argument.Value }
    return $text
  }
  return $null
}

$commands = foreach ($c in $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.CommandAst] }, $true)) {
  $argsOut = [System.Collections.Generic.List[string]]::new()
  $vars = [System.Collections.Generic.List[string]]::new()
  foreach ($e in ($c.CommandElements | Select-Object -Skip 1)) {
    $t = ConvertTo-ArgText $e
    if ($null -ne $t) { $argsOut.Add($t) }
    foreach ($v in $e.FindAll({ param($n) $n -is [System.Management.Automation.Language.VariableExpressionAst] }, $true)) {
      $vars.Add($v.VariablePath.UserPath)
    }
  }
  [ordered]@{ name = $c.GetCommandName(); args = @($argsOut); vars = @($vars) }
}

$strings = foreach ($s in $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.StringConstantExpressionAst] -or $n -is [System.Management.Automation.Language.ExpandableStringExpressionAst] }, $true)) {
  $s.Value
}

$methods = foreach ($m in $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.InvokeMemberExpressionAst] }, $true)) {
  [ordered]@{ target = $m.Expression.Extent.Text; member = $m.Member.Extent.Text; static = [bool]$m.Static }
}

[ordered]@{
  errors   = @($errors).Count
  commands = @($commands)
  strings  = @($strings)
  methods  = @($methods)
} | ConvertTo-Json -Depth 6 -Compress
