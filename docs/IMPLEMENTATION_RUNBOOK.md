# Runbook de retomada

Use este documento ao retomar a implementação do Consulta Autofill depois de
uma interrupção. Ele descreve apenas o produto público; não cole chaves,
documentos, payloads VIO, backups ou dados de clientes em issues, commits,
logs ou prompts.

## Limite de responsabilidade

| Área | Onde continua |
| --- | --- |
| Web Component, card direto, QR local, contratos, exemplos e releases | Este repositório público |
| Decode VIO, API keys, contas, billing, banco, webhooks e projetos | Serviço privado Consulta |
| Sessão do usuário, autorização e persistência do cadastro | Backend do parceiro |

O navegador nunca recebe a chave da Consulta. Ele usa somente o `project-id`
público, uma sessão efêmera e endpoints same-origin do parceiro.

## Estado atual (2026-12-12)

- **Release vigente: v0.1.22**, publicada no GitHub Releases e no CDN
  (`cdn.consulta.dev.br`, assets imutáveis com SRI/SHA-256). O npm ainda
  **não** foi publicado — falta completar escopo `@consulta-dev` + Trusted
  Publishing/OIDC (ver seção Release abaixo).
- **Em produção:** demo pública em `autofill.consulta.dev.br` e consumo no
  `recall.consulta.dev.br`, ambos servindo os assets da release vigente.
- **Runtime direto é o caminho padrão** (sem iframe): o componente importa o
  scanner do CDN e o monta no Shadow DOM. O shell legado em
  `embed.consulta.dev.br` continua apenas para compatibilidade.
- **Leitura de arquivo/PDF:** tentativas exaustivas com binarizadores
  alternativos, sharpen, escalas (0,5×/3×) e tiles sobrepostos da página
  inteira; teto de 8,38 MP e renderização de PDF até 3072px. A câmera mantém
  passe único por frame. O botão aquece sessão/runtime no hover/foco.
- **Decode:** o retorno é o documento efetivamente lido (com seu tipo),
  desde que habilitado no projeto — o `document-type` da sessão é preferência
  de fluxo, não filtro. No CRLV-e, `chassi` é exposto quando o template do
  payload o traz (ex.: CRLV Digital).
- **Organização:** este repo e o `.github` são da organização
  `consulta-dev-br`; app e motor ficam em repos privados da mesma org.

## Retomada segura

1. Confirme o checkout e preserve trabalho alheio antes de editar:

   ```bash
   git status --short
   git log --oneline -12
   ```

2. Atualize dependências e valide a base pública:

   ```bash
   corepack enable
   pnpm install --frozen-lockfile
   pnpm sanitize:public
   pnpm lint
   pnpm typecheck
   pnpm test
   pnpm build
   pnpm exec playwright install chromium firefox webkit
   pnpm test:e2e
   ```

3. Quando alterar uma ponte de backend, execute o teste do exemplo afetado e
   confira a workflow **Backend examples**. Os sete exemplos precisam manter
   autenticação do usuário, origem fixa no servidor, rate limit, timeout,
   validação estrita e ausência de logs de dados do documento.

4. Antes de enviar código público, execute novamente `pnpm sanitize:public`.
   A regra bloqueia segredos, arquivos de ambiente, bancos, backups, CPF
   válido, PDFs, imagens/documentos binários, arquivos compactados e data URLs
   extensas. Use somente fixtures sintéticas em texto/código; o único binário
   aceito é o WASM baseline explicitamente verificado por hash e licença.

## QR-only: estado e promoção

O QR-only é um candidato opt-in. `zxing-wasm` continua o baseline até que
todos os gates abaixo sejam aprovados:

- igualdade byte a byte e taxa de leitura no corpus sintético;
- corpus VIO privado, fora deste Git, com manifesto e caminho fornecidos pelo
  operador;
- p50/p95 e inicialização sem regressão acima do limite aprovado;
- artefato WASM menor conforme a meta;
- Chrome, Edge, Firefox e Safari reais, inclusive dispositivos móveis físicos;
- ausência de crescimento de memória após ciclos repetidos.

Nunca marque o QR-only como padrão apenas porque a CI pública passou. A
workflow **QR-only WASM candidate** prova reprodutibilidade e regressão no
corpus público; ela não substitui o corpus privado nem a matriz física.

## Release e distribuição

GitHub Release e CDN já estão operacionais (bucket R2, domínio
`cdn.consulta.dev.br`, smoke público e host `embed.consulta.dev.br` no ar).
Para completar o terceiro canal, o mantenedor ainda precisa prover fora do Git:

- escopo npm `@consulta-dev` com Trusted Publishing/OIDC para esta workflow
  (único pré-requisito externo pendente; até lá, integre pela versão exata do CDN);
- uma tag `v<semver>` apontando para um commit alcançável pela `main` protegida.

Variáveis/secrets do R2 ficam no ambiente GitHub `release`, nunca em arquivos
do repositório.

A workflow **Release artifacts** primeiro produz uma coleção única com
tarballs, assets de CDN, SRI, SHA-256 e SBOM. Os jobs que publicam npm,
GitHub Release e CDN ficam no ambiente `release` e exigem aprovação. Inicie o
dispatch pela `main`; a workflow valida a tag antes de executar builds. Não
publique manualmente, não use `r2.dev`, não altere assets ou tags publicados e
não mova aliases `/v1/` nesse fluxo.

Para testar a coleção sem rede, use o dry-run descrito em
[RELEASES.md](RELEASES.md#publicação-r2cdn).

## Informações mínimas para o próximo responsável

Registre apenas informações não sensíveis:

- hash atual de `main` e URL das últimas workflows CI, QR-only e backend;
- comandos executados e seus resultados;
- quais dos pré-requisitos externos acima ainda faltam;
- decisão de produto pendente, por exemplo a promoção ou não do QR-only;
- alterações locais não relacionadas que devem ser preservadas.

Não registre tokens, valores de variáveis, payloads, imagens, nomes de
clientes, CPF, CNH, CRLV, URLs privadas ou respostas da API.

## Critério de pronto para produção

O Autofill só está pronto para um parceiro real quando a ponte server-to-server
foi revisada na stack escolhida, o projeto privado autoriza a origem HTTPS
exata, a release exata está publicada no CDN/GitHub (e no npm quando o canal
abrir), o CDN passou o smoke test, a CSP/Permissions Policy está configurada e
a matriz de compatibilidade exigida foi concluída. Até lá, mantenha o uso em
demonstração ou beta controlado.
