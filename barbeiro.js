// Página do barbeiro. A senha é conferida no Apps Script; aqui só guardamos
// a chave de acesso temporária (12 h) que ele devolve.

const CHAVE_TOKEN = 'wellcortes_token_barbeiro';
const NOMES_SEMANA = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const NOMES_MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho',
    'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

const telaLogin = document.getElementById('tela-login');
const telaPainel = document.getElementById('tela-painel');
const msgLogin = document.getElementById('msg-login');
const msgPainel = document.getElementById('msg-painel');
const campoSenha = document.getElementById('senha');
const botaoEntrar = document.querySelector('#form-login button');
const caixaGanhos = document.getElementById('ganhos');
const caixaAgenda = document.getElementById('agenda');
const botaoAtualizar = document.getElementById('atualizar');

let token = localStorage.getItem(CHAVE_TOKEN) || '';

// Envia um pedido ao Apps Script. Devolve null se não houver conexão.
async function chamar(acao, extra) {
    const corpo = Object.assign({ acao: acao, token: token }, extra || {});
    try {
        const resposta = await fetch(URL_PLANILHA, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify(corpo)
        });
        return await resposta.json();
    } catch (erro) {
        return null;
    }
}

function criar(tag, classe, texto) {
    const el = document.createElement(tag);
    if (classe) el.className = classe;
    if (texto !== undefined) el.textContent = texto;  // textContent: nunca interpreta HTML
    return el;
}

function dinheiro(valor) {
    return valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function dataCurta(iso) {
    const p = iso.split('-');
    return p[2] + '/' + p[1];
}

function diaDaSemana(iso) {
    const p = iso.split('-');
    return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2])).getDay();
}

function mostrarLogin(texto) {
    token = '';
    localStorage.removeItem(CHAVE_TOKEN);
    caixaGanhos.textContent = '';
    caixaAgenda.textContent = '';
    telaPainel.hidden = true;
    telaLogin.hidden = false;
    msgLogin.textContent = texto || '';
    campoSenha.value = '';
    campoSenha.focus();
}

// ---------- Login ----------

document.getElementById('form-login').addEventListener('submit', async function (e) {
    e.preventDefault();
    const senha = campoSenha.value;
    if (senha === '') return;
    botaoEntrar.disabled = true;
    botaoEntrar.textContent = 'Entrando...';
    msgLogin.textContent = '';
    const r = await chamar('login', { senha: senha });
    botaoEntrar.disabled = false;
    botaoEntrar.textContent = 'Entrar';
    campoSenha.value = '';

    if (r === null) {
        msgLogin.textContent = 'Sem conexão. Verifique a internet e tente de novo.';
    } else if (r.ok) {
        token = r.token;
        localStorage.setItem(CHAVE_TOKEN, token);
        telaLogin.hidden = true;
        telaPainel.hidden = false;
        carregarPainel();
    } else if (r.erro === 'senha') {
        msgLogin.textContent = 'Senha incorreta.';
    } else if (r.erro === 'bloqueado') {
        msgLogin.textContent = 'Muitas tentativas erradas. Aguarde 15 minutos e tente de novo.';
    } else if (r.erro === 'sem_senha') {
        msgLogin.textContent = 'A senha ainda não foi configurada na planilha.';
    } else {
        msgLogin.textContent = 'Não foi possível entrar. Tente de novo.';
    }
});

document.getElementById('sair').addEventListener('click', function () {
    chamar('sair');  // invalida a chave no Apps Script
    mostrarLogin('Você saiu.');
});

botaoAtualizar.addEventListener('click', carregarPainel);

// ---------- Painel ----------

async function carregarPainel() {
    botaoAtualizar.disabled = true;
    msgPainel.textContent = 'Carregando...';
    const r = await chamar('painel');
    botaoAtualizar.disabled = false;

    if (r === null) {
        msgPainel.textContent = 'Sem conexão. Verifique a internet e clique em Atualizar.';
        return;
    }
    if (!r.ok) {
        if (r.erro === 'nao_autorizado') {
            mostrarLogin('Sua sessão expirou. Digite a senha de novo.');
        } else {
            msgPainel.textContent = 'Não foi possível carregar. Clique em Atualizar.';
        }
        return;
    }
    msgPainel.textContent = '';
    desenharGanhos(r.ganhos, r.hoje);
    desenharAgenda(r.agenda, r.hoje);
}

function cartaoGanhos(titulo, periodo, valores) {
    const cartao = criar('div', 'cartao');
    cartao.append(criar('h3', '', titulo), criar('p', 'periodo', periodo));
    [['Já realizado', valores.realizado, ''],
     ['Ainda agendado', valores.agendado, ''],
     ['Total', valores.realizado + valores.agendado, 'total']].forEach(function (linha) {
        const div = criar('div', 'linha-valor ' + linha[2]);
        div.append(criar('span', '', linha[0]), criar('span', '', dinheiro(linha[1])));
        cartao.append(div);
    });
    return cartao;
}

function desenharGanhos(g, hoje) {
    caixaGanhos.textContent = '';
    const mes = Number(g.mes.mes.slice(5, 7)) - 1;
    caixaGanhos.append(
        cartaoGanhos('Hoje', NOMES_SEMANA[diaDaSemana(hoje)] + ', ' + dataCurta(hoje), g.hoje),
        cartaoGanhos('Esta semana', dataCurta(g.semana.inicio) + ' a ' + dataCurta(g.semana.fim), g.semana),
        cartaoGanhos('Este mês', NOMES_MESES[mes] + ' de ' + g.mes.mes.slice(0, 4), g.mes)
    );
}

function desenharAgenda(agenda, hoje) {
    caixaAgenda.textContent = '';
    if (agenda.length === 0) {
        caixaAgenda.append(criar('p', 'vazio', 'Nenhum agendamento de hoje em diante.'));
        return;
    }
    let diaAtual = '';
    let grupo = null;
    agenda.forEach(function (a) {
        if (a.dia !== diaAtual) {
            diaAtual = a.dia;
            grupo = criar('div', 'dia-agenda');
            const titulo = NOMES_SEMANA[diaDaSemana(a.dia)] + ', ' + dataCurta(a.dia) +
                (a.dia === hoje ? ' (hoje)' : '');
            grupo.append(criar('h3', '', titulo));
            caixaAgenda.append(grupo);
        }
        grupo.append(itemAgenda(a));
    });
}

function itemAgenda(a) {
    const faltou = a.status === 'Não compareceu';
    const item = criar('div', 'agendamento' + (faltou ? ' faltou' : '') + (a.passou ? ' passou' : ''));
    item.append(criar('span', 'ag-hora', a.hora));

    const info = criar('div', 'ag-info');
    const nome = criar('div', 'ag-nome', a.nome);
    if (faltou) nome.append(criar('span', 'etiqueta', 'Não compareceu'));
    info.append(nome);
    const detalhe = criar('div', 'ag-detalhe', a.servico + ' · ' + dinheiro(a.valor) + ' · ');
    const digitos = a.telefone.replace(/\D/g, '');
    if (digitos.length >= 10) {
        const link = criar('a', '', a.telefone);
        link.href = 'https://wa.me/55' + digitos;
        link.target = '_blank';
        link.rel = 'noopener';
        detalhe.append(link);
    } else {
        detalhe.append(a.telefone || 'sem telefone');
    }
    info.append(detalhe);
    item.append(info);

    const acoes = criar('div', 'ag-acoes');
    if (faltou) {
        acoes.append(botaoAcao('Desfazer', 'botao-contorno', 'reativar', a, null));
    } else {
        if (a.passou) {
            acoes.append(botaoAcao('Não compareceu', 'botao-contorno', 'faltou', a,
                'Marcar ' + a.nome + ' como "não compareceu"? O valor sai dos ganhos.'));
        }
        acoes.append(botaoAcao('Cancelar', 'botao-perigo', 'cancelar', a,
            'Cancelar o agendamento de ' + a.nome + ' (' + dataCurta(a.dia) + ' às ' + a.hora + ')?\n' +
            'O horário fica livre no site.'));
    }
    item.append(acoes);
    return item;
}

function botaoAcao(texto, classe, acao, a, pergunta) {
    const botao = criar('button', 'botao ' + classe, texto);
    botao.type = 'button';
    botao.addEventListener('click', async function () {
        if (pergunta && !confirm(pergunta)) return;
        botao.disabled = true;
        msgPainel.textContent = 'Salvando...';
        const r = await chamar(acao, { codigo: a.codigo });
        if (r === null) {
            botao.disabled = false;
            msgPainel.textContent = 'Sem conexão. Tente de novo.';
            return;
        }
        if (!r.ok && r.erro === 'nao_autorizado') {
            mostrarLogin('Sua sessão expirou. Digite a senha de novo.');
            return;
        }
        if (!r.ok) {
            botao.disabled = false;
            msgPainel.textContent = r.mensagem || 'Não foi possível salvar.';
            return;
        }
        await carregarPainel();
        msgPainel.textContent = acao === 'cancelar' ? 'Agendamento cancelado. O horário está livre.' : 'Salvo.';
    });
    return botao;
}

// ---------- Início ----------

if (URL_PLANILHA === '') {
    msgLogin.textContent = 'Endereço da planilha não configurado (config.js).';
} else if (token !== '') {
    telaLogin.hidden = true;
    telaPainel.hidden = false;
    carregarPainel();
}
