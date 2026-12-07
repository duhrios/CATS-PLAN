# Alertas nativos do Windows

Esta integração opcional exibe a movimentação numa janela sempre visível que
reproduz o layout do alerta do app, com o conteúdo de fundo escurecido, e tenta
piscar o ícone da PWA na barra de tarefas. A sobreposição cobre o monitor que
estava em uso quando o alerta foi disparado, mesmo que outro aplicativo esteja
em primeiro plano. O app/PWA precisa continuar aberto em segundo plano para
detectar o horário da movimentação; fechar o app encerra o monitoramento.
Ela deve ser instalada somente nas máquinas de ADM/TI. Professores e demais
computadores continuam usando o alerta do site, sem instalar nada.

## Requisitos

- Windows 10/11 com Chrome ou Edge.
- A PWA Controle de Carrinhos e a extensão carregada no mesmo navegador.
- Windows PowerShell e o compilador C# do .NET Framework 4.x (normalmente já
  presentes no Windows).
- Acesso à pasta de distribuição da extensão.

## Instalação para ADM/TI

1. No Chrome/Edge, abra `chrome://extensions` ou `edge://extensions`.
2. Ative **Modo do desenvolvedor** e escolha **Carregar sem compactação**.
   Selecione a pasta `extension` desta distribuição e mantenha essa pasta no
   mesmo local.
3. Copie o **ID da extensão** mostrado no cartão da extensão (32 letras de `a`
   a `p`).
4. Abra PowerShell na pasta `host` desta distribuição e execute:

   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -ExtensionId "ID_DA_EXTENSAO"
   ```

   A instalação compila e registra o Native Messaging Host somente para a
   conta atual do Windows; não requer execução como administrador.
5. Feche e reabra o navegador. A extensão pode ser usada no domínio de produção
   configurado no `manifest.json`.

Ao atualizar esta distribuição, substitua os arquivos da pasta da extensão e
clique em **Recarregar** no cartão dela em `chrome://extensions` ou
`edge://extensions`. Para atualizar o host após uma alteração no código C#,
execute novamente o comando de instalação acima com o mesmo ID. Cada versão do
host é compilada em um executável versionado, permitindo atualizar mesmo quando
o navegador ainda mantém a versão anterior aberta. Depois, recarregue a extensão
e reabra o app para que o navegador inicie o host atualizado.

Ao disparar um alerta, a janela nativa é usada apenas depois que o host confirma
que a exibiu. Se a extensão/host estiver ausente, bloqueado ou desconectado, o
site exibe o alerta web habitual. As ações **OK**, **Movimentar** e navegação da
fila são sincronizadas com o app.

## Remoção

Feche as janelas do app e do navegador para liberar o host nativo. Em seguida,
execute na pasta `host`:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\uninstall.ps1
```

Isso remove o registro de Native Messaging e os arquivos do host instalados na
conta atual.

## Limites

- A janela não aparece sobre a tela de bloqueio do Windows, UAC ou Secure
  Desktop.
- O realce da barra depende de o navegador manter uma janela PWA visível com o
  título do produto; se o Windows/navegador não permitir identificar essa
  janela, a sobretela continuará funcionando e o alerta web permanece como
  alternativa.
- O host aceita somente mensagens Native Messaging do ID de extensão
  explicitamente registrado e não abre portas de rede.
