      /*
      * Código da planilha de agendamentos do Well Cortes (Google Apps Script).
      *
      * Este arquivo NÃO roda no site: ele é colado dentro da planilha do Google,
      * em Extensões > Apps Script. Ver o passo a passo que o Claude passou.
      *
      * - O site pergunta "quais horários estão ocupados no dia X?" (doGet) e
      *   recebe só a lista de horas, nunca nomes ou telefones.
      * - O site envia um agendamento (doPost); o código confere se o horário
      *   ainda está livre e só então grava uma linha na aba "Agendamentos".
      * - A página do barbeiro (barbeiro.html) entra com senha e pode ver a agenda,
      *   os ganhos e cancelar agendamentos.
      *
      * A SENHA NÃO FICA NESTE ARQUIVO: ela fica em Configurações do projeto >
      * Propriedades do script, com o nome SENHA_BARBEIRO.
      *
      * Para cancelar à mão, escreva "Cancelado" na coluna Status (ou apague a linha).
      */

      const NOME_ABA = 'Agendamentos';
      const CABECALHO = ['Dia', 'Horário', 'Serviço', 'Preço (R$)', 'Nome', 'Telefone',
                        'Marcado em', 'Status', 'Código'];
      const HORARIOS = ['09:00', '10:00', '11:00', '12:00', '14:00', '15:00',
                        '16:00', '17:00', '18:00', '19:00', '20:00', '21:00'];

      // Preços oficiais. O valor enviado pelo site é ignorado (poderia ser alterado).
      // Se mudar um preço aqui, mude também no index.html.
      const PRECOS = {
        'Corte': 50,
        'Corte + barba': 75,
        'Corte + cavanhaque': 65,
        'Corte + progressiva': 120,
        'Corte + luzes': 100,
        'Progressiva': 70,
        'Barba': 25,
        'Luzes': 50
      };

      // Até quantos dias à frente dá para marcar (o mesmo limite está no script.js)
      const MAX_DIAS_FUTURO = 60;

      const STATUS_CANCELADO = 'Cancelado';
      const STATUS_FALTOU = 'Não compareceu';

      const HORAS_LOGADO = 12;
      const MAX_TENTATIVAS = 5;
      const MINUTOS_BLOQUEIO = 15;

      // ---------------------------------------------------------------------------
      // Entradas

      function doGet(e) {
        const dia = (e && e.parameter && e.parameter.dia) || '';
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) {
          return json_({ ok: false, erro: 'dia_invalido' });
        }
        return json_({ ok: true, ocupados: horariosOcupados_(diaBR_(dia)) });
      }

      function doPost(e) {
        let dados;
        try {
          dados = JSON.parse(e.postData.contents);
        } catch (erro) {
          return json_({ ok: false, erro: 'dados_invalidos', mensagem: 'Dados inválidos.' });
        }
        if (!dados || typeof dados !== 'object') {
          return json_({ ok: false, erro: 'dados_invalidos', mensagem: 'Dados inválidos.' });
        }

        const acao = String(dados.acao || 'agendar');
        if (acao === 'agendar') return agendar_(dados);
        if (acao === 'login') return login_(dados);

        // Tudo daqui para baixo exige a chave de acesso do barbeiro.
        if (!chaveValida_(dados.token)) {
          return json_({ ok: false, erro: 'nao_autorizado' });
        }
        if (acao === 'painel') return painel_();
        if (acao === 'cancelar') return mudarStatus_(dados.codigo, STATUS_CANCELADO);
        if (acao === 'faltou') return mudarStatus_(dados.codigo, STATUS_FALTOU);
        if (acao === 'reativar') return mudarStatus_(dados.codigo, '');
        if (acao === 'sair') {
          PropertiesService.getScriptProperties().deleteProperty('TOKEN_' + dados.token);
          return json_({ ok: true });
        }
        return json_({ ok: false, erro: 'acao_invalida' });
      }

      // ---------------------------------------------------------------------------
      // Agendamento feito pelo cliente

      function agendar_(dados) {
        const dia = String(dados.dia || '');
        const hora = String(dados.hora || '');
        const nome = String(dados.nome || '').trim().slice(0, 100);
        const telefone = String(dados.telefone || '').trim().slice(0, 30);
        const servico = String(dados.servico || '').trim();

        if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || HORARIOS.indexOf(hora) === -1 ||
            nome === '' || !PRECOS.hasOwnProperty(servico)) {
          return json_({ ok: false, erro: 'dados_invalidos', mensagem: 'Preencha todos os campos.' });
        }
        const digitos = telefone.replace(/\D/g, '');
        if (digitos.length < 10 || digitos.length > 11) {
          return json_({ ok: false, erro: 'telefone_invalido', mensagem: 'Digite um telefone válido com DDD.' });
        }
        // Datas que não existem (ex.: 31/02) mudam ao passar pelo calendário
        if (somarDias_(dia, 0) !== dia) {
          return json_({ ok: false, erro: 'dia_invalido', mensagem: 'Essa data não existe.' });
        }
        const hoje = hojeISO_();
        if (dia < hoje) {
          return json_({ ok: false, erro: 'dia_passado', mensagem: 'Esse dia já passou.' });
        }
        if (dia === hoje && hora <= Utilities.formatDate(new Date(), fuso_(), 'HH:mm')) {
          return json_({ ok: false, erro: 'hora_passada', mensagem: 'Esse horário já passou. Escolha outro.' });
        }
        if (dia > somarDias_(hoje, MAX_DIAS_FUTURO)) {
          return json_({ ok: false, erro: 'dia_distante', mensagem: 'Só é possível marcar com até ' + MAX_DIAS_FUTURO + ' dias de antecedência.' });
        }

        // Domingo (0) e segunda (1) não há atendimento
        const semana = diaDaSemana_(dia);
        if (semana === 0 || semana === 1) {
          return json_({ ok: false, erro: 'dia_fechado', mensagem: 'Não há atendimento aos domingos e segundas-feiras.' });
        }

        // A trava impede que dois clientes gravem o mesmo horário ao mesmo tempo.
        const trava = LockService.getScriptLock();
        if (!trava.tryLock(15000)) {
          return json_({ ok: false, erro: 'ocupado_sistema', mensagem: 'Muitos acessos agora. Tente de novo.' });
        }
        try {
          const dataBR = diaBR_(dia);
          if (horariosOcupados_(dataBR).indexOf(hora) !== -1) {
            return json_({ ok: false, erro: 'ocupado' });
          }
          const agora = Utilities.formatDate(new Date(), fuso_(), 'dd/MM/yyyy HH:mm');
          // O apóstrofo faz a planilha guardar tudo como texto (sem virar fórmula
          // nem ser convertido para data/hora/número).
          aba_().appendRow([dataBR, hora, servico, PRECOS[servico], nome, telefone, agora, '', novoCodigo_()]
            .map(function (v) { return "'" + v; }));
          return json_({ ok: true });
        } finally {
          trava.releaseLock();
        }
      }

      // ---------------------------------------------------------------------------
      // Senha e chave de acesso do barbeiro

      function login_(dados) {
        const propriedades = PropertiesService.getScriptProperties();
        const senhaCerta = propriedades.getProperty('SENHA_BARBEIRO');
        if (!senhaCerta) {
          return json_({ ok: false, erro: 'sem_senha' });
        }

        const cache = CacheService.getScriptCache();
        const tentativas = Number(cache.get('tentativas_senha') || 0);
        if (tentativas >= MAX_TENTATIVAS) {
          return json_({ ok: false, erro: 'bloqueado' });
        }
        if (String(dados.senha || '') !== senhaCerta) {
          cache.put('tentativas_senha', String(tentativas + 1), MINUTOS_BLOQUEIO * 60);
          return json_({ ok: false, erro: 'senha' });
        }
        cache.remove('tentativas_senha');

        // Apaga chaves vencidas e cria uma nova
        const agora = Date.now();
        const todas = propriedades.getProperties();
        Object.keys(todas).forEach(function (nome) {
          if (nome.indexOf('TOKEN_') === 0 && Number(todas[nome]) < agora) {
            propriedades.deleteProperty(nome);
          }
        });
        const token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
        propriedades.setProperty('TOKEN_' + token, String(agora + HORAS_LOGADO * 3600 * 1000));
        return json_({ ok: true, token: token });
      }

      function chaveValida_(token) {
        if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) return false;
        const validade = PropertiesService.getScriptProperties().getProperty('TOKEN_' + token);
        return validade !== null && Number(validade) > Date.now();
      }

      // ---------------------------------------------------------------------------
      // Painel do barbeiro

      function painel_() {
        const trava = LockService.getScriptLock();
        if (!trava.tryLock(15000)) {
          return json_({ ok: false, erro: 'ocupado_sistema' });
        }
        let lista;
        try {
          lista = lerAgendamentos_();
        } finally {
          trava.releaseLock();
        }

        const hoje = hojeISO_();
        const agora = Utilities.formatDate(new Date(), fuso_(), 'HH:mm');
        const inicioSemana = somarDias_(hoje, -diaDaSemana_(hoje));  // domingo
        const fimSemana = somarDias_(inicioSemana, 6);                // sábado
        const mes = hoje.slice(0, 7);

        const ganhos = {
          hoje: { realizado: 0, agendado: 0 },
          semana: { realizado: 0, agendado: 0, inicio: inicioSemana, fim: fimSemana },
          mes: { realizado: 0, agendado: 0, mes: mes }
        };
        const agenda = [];

        lista.forEach(function (a) {
          const passou = a.dia < hoje || (a.dia === hoje && a.hora !== '' && a.hora <= agora);
          if (a.status === '') {
            const tipo = passou ? 'realizado' : 'agendado';
            if (a.dia === hoje) ganhos.hoje[tipo] += a.valor;
            if (a.dia >= inicioSemana && a.dia <= fimSemana) ganhos.semana[tipo] += a.valor;
            if (a.dia.slice(0, 7) === mes) ganhos.mes[tipo] += a.valor;
          }
          if (a.dia >= hoje && a.status !== STATUS_CANCELADO) {
            agenda.push({
              codigo: a.codigo, dia: a.dia, hora: a.hora, nome: a.nome, telefone: a.telefone,
              servico: a.servico, valor: a.valor, status: a.status, passou: passou
            });
          }
        });
        agenda.sort(function (x, y) {
          return (x.dia + x.hora) < (y.dia + y.hora) ? -1 : 1;
        });

        return json_({ ok: true, hoje: hoje, agora: agora, ganhos: ganhos, agenda: agenda });
      }

      function mudarStatus_(codigo, novoStatus) {
        codigo = String(codigo || '');
        if (!/^[0-9a-f]{10}$/.test(codigo)) {
          return json_({ ok: false, erro: 'codigo_invalido', mensagem: 'Agendamento não encontrado.' });
        }
        const trava = LockService.getScriptLock();
        if (!trava.tryLock(15000)) {
          return json_({ ok: false, erro: 'ocupado_sistema', mensagem: 'Muitos acessos agora. Tente de novo.' });
        }
        try {
          const a = lerAgendamentos_().filter(function (x) { return x.codigo === codigo; })[0];
          if (!a) {
            return json_({ ok: false, erro: 'nao_encontrado', mensagem: 'Agendamento não encontrado. Atualize a página.' });
          }
          // Só volta ao normal quem estava como "Não compareceu"; um cancelado
          // não pode voltar, porque o horário pode já ter sido marcado por outro.
          if (novoStatus === '' && a.status !== STATUS_FALTOU) {
            return json_({ ok: false, erro: 'nao_permitido', mensagem: 'Esse agendamento não pode ser reativado.' });
          }
          aba_().getRange(a.linha, 8).setValue(novoStatus === '' ? '' : "'" + novoStatus);
          return json_({ ok: true });
        } finally {
          trava.releaseLock();
        }
      }

      // Lê todas as linhas. Linhas sem código (digitadas à mão ou antigas) ganham
      // um, para o botão Cancelar sempre acertar a linha certa.
      function lerAgendamentos_() {
        const aba = aba_();
        const ultima = aba.getLastRow();
        if (ultima < 2) return [];
        const valores = aba.getRange(2, 1, ultima - 1, CABECALHO.length).getDisplayValues();
        const lista = [];
        valores.forEach(function (l, i) {
          const dataBR = normalizarData_(l[0]);
          if (dataBR === '') return;
          let codigo = String(l[8]).trim();
          if (!/^[0-9a-f]{10}$/.test(codigo)) {
            codigo = novoCodigo_();
            aba.getRange(i + 2, 9).setValue("'" + codigo);
          }
          const p = dataBR.split('/');
          lista.push({
            linha: i + 2,
            dia: p[2] + '-' + p[1] + '-' + p[0],
            hora: normalizarHora_(l[1]),
            servico: String(l[2]).trim(),
            valor: lerValor_(l[3]),
            nome: String(l[4]).trim(),
            telefone: String(l[5]).trim(),
            status: normalizarStatus_(l[7]),
            codigo: codigo
          });
        });
        return lista;
      }

      // ---------------------------------------------------------------------------
      // Planilha

      function aba_() {
        const planilha = SpreadsheetApp.getActiveSpreadsheet();
        let aba = planilha.getSheetByName(NOME_ABA);
        if (!aba) {
          aba = planilha.insertSheet(NOME_ABA);
          aba.appendRow(CABECALHO);
          aba.setFrozenRows(1);
        } else if (String(aba.getRange(1, 8).getValue()) === '') {
          // Planilha criada pela versão anterior: acrescenta as colunas novas
          aba.getRange(1, 8, 1, 2).setValues([['Status', 'Código']]);
        }
        return aba;
      }

      // Lê as colunas Dia, Horário e Status como aparecem na tela, para funcionar
      // também com linhas que o barbeiro digitar à mão (ex.: 20/12/2026 e 9:00).
      function horariosOcupados_(dataBR) {
        const aba = aba_();
        const ultima = aba.getLastRow();
        if (ultima < 2) return [];
        return aba.getRange(2, 1, ultima - 1, 8).getDisplayValues()
          .filter(function (linha) {
            return normalizarData_(linha[0]) === dataBR && normalizarStatus_(linha[7]) !== STATUS_CANCELADO;
          })
          .map(function (linha) { return normalizarHora_(linha[1]); })
          .filter(function (hora) { return hora !== ''; });
      }

      // ---------------------------------------------------------------------------
      // Ajudantes

      function fuso_() {
        return SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();
      }

      function hojeISO_() {
        return Utilities.formatDate(new Date(), fuso_(), 'yyyy-MM-dd');
      }

      function diaDaSemana_(iso) {
        const p = iso.split('-');
        return new Date(Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2]))).getUTCDay();
      }

      function somarDias_(iso, dias) {
        const p = iso.split('-');
        return new Date(Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2]) + dias))
          .toISOString().slice(0, 10);
      }

      function novoCodigo_() {
        return Utilities.getUuid().replace(/-/g, '').slice(0, 10);
      }

      function diaBR_(iso) {
        const p = iso.split('-');
        return p[2] + '/' + p[1] + '/' + p[0];
      }

      function normalizarData_(texto) {
        const m = String(texto).match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
        if (!m) return '';
        return ('0' + m[1]).slice(-2) + '/' + ('0' + m[2]).slice(-2) + '/' + m[3];
      }

      function normalizarHora_(texto) {
        const m = String(texto).match(/(\d{1,2}):(\d{2})/);
        if (!m) return '';
        return ('0' + m[1]).slice(-2) + ':' + m[2];
      }

      // Aceita "Cancelado", "cancelada", "não compareceu", "faltou"...
      function normalizarStatus_(texto) {
        const t = String(texto).trim().toLowerCase();
        if (t === '') return '';
        if (t.indexOf('cancel') === 0) return STATUS_CANCELADO;
        if (t.indexOf('compareceu') !== -1 || t.indexOf('faltou') === 0) return STATUS_FALTOU;
        return '';
      }

      // Aceita "50", "50,00", "R$ 1.234,50"...
      function lerValor_(texto) {
        let t = String(texto).replace(/[^\d,.]/g, '');
        if (t.indexOf(',') !== -1) t = t.replace(/\./g, '').replace(',', '.');
        const n = Number(t);
        return isFinite(n) ? n : 0;
      }

      function json_(objeto) {
        return ContentService.createTextOutput(JSON.stringify(objeto))
          .setMimeType(ContentService.MimeType.JSON);
      }
