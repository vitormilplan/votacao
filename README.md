# Votação ao vivo (alternativa ao Mentimeter)

Site estático (GitHub Pages) com sincronização em tempo real pelo Firebase. Grátis, sem anúncios, sem limite de perguntas ou de salas.

**Tipos de pergunta:** múltipla escolha · nuvem de palavras · resposta aberta · escala/nota · quiz com ranking · perguntas da plateia (com votos 👍)

- `index.html` → a plateia abre no celular
- `apresentador.html` → você cria a sala, monta as perguntas e projeta

---

## Passo a passo (uns 15 minutos, só na primeira vez)

### 1. Criar o projeto no Firebase
1. Acesse <https://console.firebase.google.com> e clique em **Criar um projeto**. Dê um nome qualquer e pode desativar o Google Analytics.
2. No menu lateral, abra **Criação → Authentication**, clique em **Vamos começar**, depois na aba **Método de login**, escolha **Anônimo** e **ative**.
3. No menu lateral, abra **Criação → Realtime Database** e clique em **Criar banco de dados**.
   - Local: **Estados Unidos (us-central1)**
   - Modo: **bloqueado**
4. Ainda no Realtime Database, abra a aba **Regras**, apague tudo, cole o conteúdo do arquivo `database.rules.json` e clique em **Publicar**.

### 2. Conectar o site ao Firebase
1. Clique na engrenagem ⚙ e depois em **Configurações do projeto**. Em "Seus apps", clique no ícone **`</>`** (Web), dê um apelido e clique em **Registrar app**. *Não* marque Firebase Hosting.
2. O Firebase mostra um bloco `const firebaseConfig = { ... }`. Copie os valores para o arquivo **`js/firebase-config.js`**.
   - Confira se tem a linha **`databaseURL`**. Se não tiver, copie a URL que aparece no topo da página do Realtime Database (algo como `https://seu-projeto-default-rtdb.firebaseio.com`).

> A `apiKey` do Firebase pode ficar pública no GitHub, é assim mesmo que ele funciona. O que protege os dados são as regras do passo 1.4.

### 3. Publicar no GitHub Pages
1. Crie um repositório **público** no GitHub (ex.: `votacao`).
2. Clique em **Add file**, depois em **Upload files**, e arraste **todo o conteúdo** desta pasta: `index.html`, `apresentador.html`, as pastas `css/` e `js/` e o `database.rules.json`. Clique em **Commit**.
3. No repositório, abra **Settings → Pages**. Em "Branch", escolha **main** e **/ (root)** e clique em **Save**.
4. Em 1 a 2 minutos, o site estará em `https://SEU-USUARIO.github.io/votacao/`.
5. (Recomendado) No Firebase, abra **Authentication → Configurações → Domínios autorizados** e adicione `SEU-USUARIO.github.io`.

---

## Como usar no evento

1. Abra `https://SEU-USUARIO.github.io/votacao/apresentador.html` **no computador que vai projetar**.
2. **Crie a sala**, adicione as perguntas e clique em **▶ Apresentar**.
3. A primeira tela mostra o **QR code e o código**. A plateia entra pelo celular.
4. Use **→ / ←** (ou o passador de slides) para avançar. Outros atalhos:
   - **F**: tela cheia
   - **Q**: volta ao QR code
   - **R**: oculta ou mostra os resultados
   - Os botões de controle somem sozinhos quando o mouse fica parado.
5. **Quiz:** clique em **▶ Iniciar quiz**. O tempo encerra sozinho, ou antes, se todo mundo já tiver respondido. Depois mostre o **🏆 Ranking**.
6. No final, em **Editar**, clique em **⬇ Exportar CSV** para baixar todas as respostas (abre no Excel).

**Importante:**
- A sala fica ligada ao navegador que a criou (login anônimo). Crie e apresente no **mesmo computador e navegador** e não limpe os dados do navegador antes do evento.
- Cada celular vota uma vez por pergunta. A pessoa pode alterar o voto enquanto a votação estiver aberta.
- Faça um teste antes com 2 ou 3 celulares.

## Locais / obras e identificação
- No editor, cadastre as obras no quadro **📍 Locais / obras**, no topo da coluna da esquerda.
- Ao entrar, cada pessoa informa **nome** e **local**. Os dois são obrigatórios e escolhidos **uma vez só** por sala: o próprio banco bloqueia a troca.
- Os nomes **não aparecem no telão** nem para os outros participantes. A exceção é o ranking do quiz.
- Você vê nome e local na sua visão do apresentador e no CSV.
- **Filtro por obra:**
  - Na visão do apresentador, o seletor "📍 Todas as obras" filtra **só a sua tela**.
  - No **resumo final**, o filtro vale também para o telão. O resumo traz ainda o quadro "Participação por obra".

## Blocos e gabarito
Um bloco é um grupo de perguntas com resultado próprio, como "Ações menos aderentes" ou "Programas". Dentro do bloco cabe qualquer tipo de pergunta, e também dá para ter perguntas fora de bloco.

1. **Crie o bloco** na caixa **📂 Blocos** do editor. A linha de baixo é o **modelo de opções**, separadas por ponto e vírgula, por exemplo `Estratégico; Rotina; Não aplicável`. Toda múltipla escolha nova do bloco já vem com essas opções, e você pode editá-las pergunta por pergunta.
2. **Coloque as perguntas no bloco.** Use o campo **Bloco** do formulário. Novos itens entram logo depois do item selecionado e herdam o bloco dele.
3. **Marque quais perguntas são confrontadas.** Na múltipla escolha, cada pergunta tem a opção **✅ Confrontar com o gabarito**, que só vale para resposta única. Ao marcar, escolha a **resposta oficial**, que fica escondida da plateia. Perguntas do bloco sem essa marca aparecem apenas no resumo final normal.
4. **📊 Mostrar votos ao vivo no telão:** escolha em cada slide de múltipla escolha.
   - Vem ligado nas perguntas normais e desligado quando o slide tem gabarito.
   - Desligado, o telão mostra só quantos já responderam, e os votos aparecem quando você clica em **Encerrar votação**.
   - Na visão do apresentador você sempre vê tudo.
5. **Adicione um 📊 Resultado do bloco** no ponto em que quiser revelar o gabarito. Ele mostra:
   - a resposta oficial e a % de votos de cada pergunta confrontada;
   - em vermelho, as perguntas com **50% ou mais de votos diferentes da oficial**;
   - primeiro as **com divergência**, depois as **com consenso**; as páginas se ajustam ao tamanho da tela e o telão mostra "Página X de Y". O botão de revotar funciona em qualquer página.
6. **↻ Revotar divergentes** cria a 2ª rodada logo depois do resultado, só com as divergentes, e um **Resultado da revotação**. O que continuar com 50% ou mais fica em vermelho como **mantém como definido**.

**Regras da revotação:**
- Na revotação aparecem só as opções **mais votadas** na 1ª rodada, no mínimo 2. Se houver empate na disputa por uma vaga, as empatadas entram juntas. Você pode ajustar no slide da 2ª rodada, marcando ou desmarcando "na revotação" em cada opção.
- No bloco, **🚫 Não revota** marca as respostas oficiais que não vão para revotação. A opção com "Anual" vem marcada. Uma pergunta divergente com esse gabarito aparece em vermelho com "não revota" e fica fora do botão ↻ Revotar divergentes.
- No resultado, as divergentes e as com consenso ficam em **páginas separadas**.

Slides do tipo antigo "Classificação" são convertidos sozinhos em múltipla escolha com gabarito ao abrir a sala, mantendo o texto, as opções e as respostas oficiais.

**Slide de texto no bloco:** no topo do editor do slide há o campo **Bloco**, para deixar o slide junto com as perguntas daquele bloco na lista.

**Formas nos slides:** no editor do slide, **⬛ Forma** insere retângulo, retângulo arredondado, círculo, triângulo, linha, seta, selo de visto e estrela. Com a forma selecionada aparece uma barra com preenchimento, contorno, espessura e transparência. **↻ Girar** gira 45° a cada clique, e Shift ao puxar o canto mantém a proporção.

**Duplicar:** o botão **⧉** em cada item da lista copia o slide ou a pergunta inteira (opções, gabarito, notas, layout) para logo abaixo, sem os votos.

**Valores automáticos nos slides de texto:** clique numa caixa de texto e use **🔢 Valor automático**. Dá para inserir, por exemplo, "Divergências na 1ª rodada", "% de consenso", "Lista que mantém como definido" ou "Obra com mais divergência". Os números se atualizam sozinhos.

**Relatórios:**
- O resumo final tem um cartão por bloco, com a divergência por obra.
- **⬇ CSV blocos** traz uma linha por pergunta e rodada, com os votos, o gabarito, a % de divergência, a situação e a divergência por obra.

## Público esperado, presença e abstenção
- No editor, preencha **👥 Público esperado**, no topo do quadro de obras.
- **Tela de entrada:** mostra "X de Y já entraram", com barra de progresso e **os nomes de quem está entrando**. Os mais recentes aparecem primeiro, e a obra não aparece.
- **Rodapé de cada pergunta:** visível para todos no telão, mostra **Na sala · Ausentes · Responderam · Faltam**.
  - Na sala = Responderam + Faltam.
  - Previsto = Na sala + Ausentes.
- **🤐 Permitir "Prefiro não opinar":** marque na múltipla escolha ou na escala. A abstenção **fica fora das porcentagens e do cálculo de divergência**. No resultado e no CSV ela aparece contada à parte.

## Duas telas (notebook + projetor)
1. Ligue o notebook no projetor em modo **Estender** (Windows: tecla **Win + P → Estender**).
2. No editor, clique em **🖥 Duas telas**. Abre uma janela nova, que é o **telão**.
3. Arraste a janela do telão para o projetor, clique nela e aperte **F** (tela cheia).
4. No notebook fica a **visão do apresentador**:
   - respostas ao vivo, mesmo quando o telão está escondendo;
   - cronômetro, quem já respondeu, o que vem a seguir, suas **notas** e as reações recebidas.
5. Controle tudo pelo notebook (setas ou passador de slides). O telão acompanha sozinho.
6. Se fechar o telão sem querer, clique em **🖥 Abrir telão** na visão do apresentador.

**Notas do apresentador:** cada pergunta e slide tem um campo "Notas do apresentador" no editor. Elas não aparecem para a plateia nem no telão.

**Reações:** depois de responder, e nas telas de espera e nos slides, o celular mostra 👍 👏 ❤️ 😮 😂 ❓. Os emojis sobem no telão, sem identificar quem mandou, no máximo 1 a cada 2 segundos por pessoa. Use o botão **😀 Reações on/off** para desligar em momentos sérios.

> ⚠️ **Atualize as regras do banco:** esta versão tem regras novas (reações, locais, trava de nome/local e blocos). Cole de novo o conteúdo de `database.rules.json` em Realtime Database → Regras e clique em **Publicar**. Sem isso, as reações não funcionam.

## Teste de carga (antes do evento)
1. Abra `https://SEU-USUARIO.github.io/votacao/teste-carga.html?c=CÓDIGO` **no mesmo navegador do apresentador**.
2. Escolha quantos participantes simular (até 90) e clique em **▶ Iniciar teste**. Cada um faz login, entra com nome e obra e fica conectado, como um celular de verdade.
3. Em **outra aba**, abra o painel e apresente normalmente. Os participantes simulados respondem tudo, mandam reações e perguntas, e votam.
4. Acompanhe na página de teste: conectados, respostas, **tempo médio de gravação** e **erros**.
5. No final, clique em **⏹ Desconectar todos** e depois em **🧹 Apagar dados do teste**. Isso remove os participantes "Teste NN", as respostas deles e as reações. As perguntas não são apagadas.

> Depois do teste, pode apagar `teste-carga.html` do repositório. Ele não dá acesso a nada que um participante comum já não tenha, mas não precisa ficar público no dia do evento.

## Limites do plano grátis do Firebase (Spark)
- **100 conexões simultâneas**: 65 pessoas mais o telão cabem com folga.
- 1 GB armazenado e 10 GB de download por mês: dá para milhares de votações.
- Se um dia passar de 100 pessoas ao mesmo tempo, dá para mudar para o plano Blaze (pago por uso, que costuma custar centavos para eventos).

## Testar no seu computador (opcional)
Na pasta do projeto, rode `python -m http.server 8000` e abra `http://localhost:8000/apresentador.html`.
