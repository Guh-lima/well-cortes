// Número do WhatsApp da barbearia, só dígitos com DDD (ex.: '11999999999').
const WHATSAPP_BARBEARIA = '11945709617';

// O endereço da planilha (URL_PLANILHA) fica em config.js.

let horarioEscolhido = '';
let servicoEscolhido = '';
let precoEscolhido = '';

const mensagem = document.getElementById('mensagem');
const campoDia = document.getElementById('dia');
const avisoHorarios = document.getElementById('aviso-horarios');
const linkWhatsapp = document.getElementById('link-whatsapp');
const botaoMarcar = document.querySelector('#form-agendamento button[type="submit"]');
const botoesHora = document.querySelectorAll('.hora');

function doisDigitos(n) {
    return String(n).padStart(2, '0');
}

// Data de hoje no fuso local (toISOString usaria UTC e erraria o dia à noite)
function hojeISO() {
    const d = new Date();
    return d.getFullYear() + '-' + doisDigitos(d.getMonth() + 1) + '-' + doisDigitos(d.getDate());
}

function agoraHHMM() {
    const d = new Date();
    return doisDigitos(d.getHours()) + ':' + doisDigitos(d.getMinutes());
}

// Dias sem atendimento (0 = domingo, 1 = segunda, ..., 6 = sábado)
const DIAS_FECHADOS = [0, 1];

// Até quantos dias à frente dá para marcar (o mesmo limite está no Apps Script)
const MAX_DIAS_FUTURO = 60;

function ultimoDiaISO() {
    const d = new Date();
    d.setDate(d.getDate() + MAX_DIAS_FUTURO);
    return d.getFullYear() + '-' + doisDigitos(d.getMonth() + 1) + '-' + doisDigitos(d.getDate());
}

function diaDaSemana(iso) {
    const p = iso.split('-');
    return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2])).getDay();
}

// ---------- Calendário ----------
// Dias que já passaram, distantes demais ou fechados aparecem apagados e não podem ser clicados.
const calendario = document.getElementById('calendario');
const NOMES_MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho',
    'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const NOMES_SEMANA = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira',
    'quinta-feira', 'sexta-feira', 'sábado'];
const INICIAIS_SEMANA = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];

const hoje = new Date();
const mesAtual = { ano: hoje.getFullYear(), mes: hoje.getMonth() };
let mesVisivel = { ano: mesAtual.ano, mes: mesAtual.mes };

function criar(tag, classe, texto) {
    const el = document.createElement(tag);
    if (classe) el.className = classe;
    if (texto !== undefined) el.textContent = texto;
    return el;
}

function mudarMes(delta) {
    const d = new Date(mesVisivel.ano, mesVisivel.mes + delta, 1);
    mesVisivel = { ano: d.getFullYear(), mes: d.getMonth() };
    desenharCalendario();
}

function desenharCalendario() {
    calendario.textContent = '';
    const ano = mesVisivel.ano;
    const mes = mesVisivel.mes;
    const hojeTexto = hojeISO();
    const ultimoDia = ultimoDiaISO();

    const topo = criar('div', 'cal-topo');
    const anterior = criar('button', 'cal-nav', '‹');
    anterior.type = 'button';
    anterior.setAttribute('aria-label', 'Mês anterior');
    anterior.disabled = ano === mesAtual.ano && mes === mesAtual.mes;
    anterior.addEventListener('click', function () { mudarMes(-1); });
    const proximo = criar('button', 'cal-nav', '›');
    proximo.type = 'button';
    proximo.setAttribute('aria-label', 'Próximo mês');
    proximo.disabled = ano + '-' + doisDigitos(mes + 1) >= ultimoDia.slice(0, 7);
    proximo.addEventListener('click', function () { mudarMes(1); });
    topo.append(anterior, criar('span', 'cal-titulo', NOMES_MESES[mes] + ' ' + ano), proximo);

    const grade = criar('div', 'cal-grade');
    INICIAIS_SEMANA.forEach(function (letra) {
        grade.append(criar('span', 'cal-semana', letra));
    });
    const primeiroDiaSemana = new Date(ano, mes, 1).getDay();
    for (let i = 0; i < primeiroDiaSemana; i++) {
        grade.append(criar('span'));
    }
    const diasNoMes = new Date(ano, mes + 1, 0).getDate();
    for (let d = 1; d <= diasNoMes; d++) {
        const iso = ano + '-' + doisDigitos(mes + 1) + '-' + doisDigitos(d);
        const semana = new Date(ano, mes, d).getDay();
        const fechado = DIAS_FECHADOS.indexOf(semana) !== -1;
        const botao = criar('button', 'dia-cal', String(d));
        botao.type = 'button';
        botao.disabled = fechado || iso < hojeTexto || iso > ultimoDia;
        if (fechado) botao.classList.add('fechado');
        if (iso === hojeTexto) botao.classList.add('hoje');
        if (iso === campoDia.value) botao.classList.add('selecionado');
        botao.setAttribute('aria-pressed', iso === campoDia.value ? 'true' : 'false');
        botao.setAttribute('aria-label', NOMES_SEMANA[semana] + ', ' + d + ' de ' + NOMES_MESES[mes] +
            (fechado ? ' (sem atendimento)' : ''));
        botao.addEventListener('click', function () {
            campoDia.value = iso;
            mensagem.textContent = '';
            esconderWhatsapp();
            desenharCalendario();
            atualizarHorarios();
        });
        grade.append(botao);
    }
    calendario.append(topo, grade);
}

function limparHorarios() {
    horarioEscolhido = '';
    botoesHora.forEach(function (b) {
        b.classList.remove('selecionado');
    });
}

function esconderWhatsapp() {
    linkWhatsapp.style.display = 'none';
}

// Libera só os horários livres do dia escolhido.
// "consultaAtual" evita que uma resposta atrasada de outro dia sobrescreva a atual.
let consultaAtual = 0;
async function atualizarHorarios() {
    limparHorarios();
    const dia = campoDia.value;
    const consulta = ++consultaAtual;
    botoesHora.forEach(function (b) {
        b.disabled = true;
        b.classList.remove('ocupado');
    });

    if (dia === '') {
        avisoHorarios.textContent = 'Escolha o dia para ver os horários livres.';
        return;
    }

    if (DIAS_FECHADOS.indexOf(diaDaSemana(dia)) !== -1) {
        avisoHorarios.textContent = 'Não há atendimento aos domingos e segundas-feiras. Escolha outro dia.';
        return;
    }

    let ocupados = [];
    if (URL_PLANILHA !== '') {
        avisoHorarios.textContent = 'Carregando horários...';
        try {
            const resposta = await fetch(URL_PLANILHA + '?dia=' + encodeURIComponent(dia));
            const dados = await resposta.json();
            if (!dados.ok) throw new Error(dados.erro);
            ocupados = dados.ocupados;
        } catch (erro) {
            if (consulta === consultaAtual) {
                avisoHorarios.textContent = 'Não foi possível carregar os horários. Verifique a internet e escolha o dia de novo.';
            }
            return;
        }
        if (consulta !== consultaAtual) return;
    }

    const ehHoje = dia === hojeISO();
    const agora = agoraHHMM();
    let livres = 0;
    botoesHora.forEach(function (b) {
        const hora = b.textContent;
        const ocupado = ocupados.indexOf(hora) !== -1;
        const passou = ehHoje && hora <= agora;
        b.disabled = ocupado || passou;
        if (ocupado) b.classList.add('ocupado');
        if (!b.disabled) livres++;
    });
    avisoHorarios.textContent = livres === 0 ? 'Não há horários livres neste dia.' : '';
}


botoesHora.forEach(function (botao) {
    botao.addEventListener('click', function () {
        limparHorarios();
        botao.classList.add('selecionado');
        horarioEscolhido = botao.textContent;
        mensagem.textContent = '';
        esconderWhatsapp();
    });
});

// Trava a tela enquanto o agendamento é enviado, para nada mudar no meio.
function travarTela(travar) {
    document.getElementById('cabecalho').inert = travar;
    document.getElementById('form-agendamento').inert = travar;
    botaoMarcar.disabled = travar;
    botaoMarcar.textContent = travar ? 'Marcando...' : 'Marcar horário';
}

// Envia o agendamento para a planilha. Devolve null se não houver conexão.
async function gravarNaPlanilha(agendamento) {
    try {
        // text/plain evita a checagem extra (CORS) que o Google não aceita
        const resposta = await fetch(URL_PLANILHA, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify(agendamento)
        });
        return await resposta.json();
    } catch (erro) {
        return null;
    }
}

document.getElementById('form-agendamento').addEventListener('submit', async function (e) {
    e.preventDefault();
    const formulario = this;
    esconderWhatsapp();

    if (campoDia.value === '') {
        mensagem.textContent = 'Escolha o dia';
        return;
    }
    if (horarioEscolhido === '') {
        mensagem.textContent = 'Escolha um horário';
        return;
    }
    const nome = document.getElementById('nome').value.trim();
    if (nome === '') {
        mensagem.textContent = 'Digite seu nome';
        return;
    }
    const telefone = document.getElementById('telefone').value.trim();
    const digitosTelefone = telefone.replace(/\D/g, '');
    if (digitosTelefone.length < 10 || digitosTelefone.length > 11) {
        mensagem.textContent = 'Digite um telefone válido com DDD';
        return;
    }
    const partesData = campoDia.value.split('-');
    const dataFormatada = partesData[2] + '/' + partesData[1] + '/' + partesData[0];

    // Guarda o que foi enviado: a confirmação usa estes valores, não a tela.
    const agendamento = {
        dia: campoDia.value,
        hora: horarioEscolhido,
        servico: servicoEscolhido,
        preco: precoEscolhido,
        nome: nome,
        telefone: telefone
    };

    if (URL_PLANILHA !== '') {
        travarTela(true);
        mensagem.textContent = '';
        const resposta = await gravarNaPlanilha(agendamento);
        travarTela(false);

        if (resposta === null) {
            mensagem.textContent = 'Não foi possível marcar. Verifique a internet e tente de novo.';
            return;
        }
        if (!resposta.ok) {
            if (resposta.erro === 'ocupado') {
                mensagem.textContent = 'Esse horário acabou de ser ocupado. Escolha outro.';
                atualizarHorarios();
            } else {
                mensagem.textContent = resposta.mensagem || 'Não foi possível marcar. Tente de novo.';
            }
            return;
        }
    }

    mensagem.textContent = 'Horário marcado, ' + nome + '! ' + agendamento.servico +
        ' (R$ ' + agendamento.preco + ') no dia ' + dataFormatada + ' às ' + agendamento.hora + '.';

    if (WHATSAPP_BARBEARIA !== '') {
        const texto = 'Olá! Marquei um horário pelo site.\n' +
            'Nome: ' + nome + '\n' +
            'Telefone: ' + telefone + '\n' +
            'Serviço: ' + agendamento.servico + ' (R$ ' + agendamento.preco + ')\n' +
            'Dia: ' + dataFormatada + ' às ' + agendamento.hora + '\n' +
            'Endereço: R. Alessandro Bibiena, 527 - Jardim Jaqueline, São Paulo - SP';
        linkWhatsapp.href = 'https://wa.me/55' + WHATSAPP_BARBEARIA + '?text=' + encodeURIComponent(texto);
        linkWhatsapp.style.display = 'inline-block';
    }

    formulario.reset();
    campoDia.value = '';  // o reset não limpa campos escondidos
    desenharCalendario();
    atualizarHorarios();
});

window.addEventListener('load', function () {
    setTimeout(function () {
        document.getElementById('splash').classList.add('sumir');
        document.getElementById('servicos').style.display = 'flex';
    }, 1000);
});

document.querySelectorAll('.servico').forEach(function (botao) {
    botao.addEventListener('click', function () {
        servicoEscolhido = botao.dataset.nome;
        precoEscolhido = botao.dataset.preco;
        document.getElementById('servicos').style.display = 'none';
        document.getElementById('cabecalho').style.display = 'flex';
        document.getElementById('resumo').textContent = servicoEscolhido + ' - R$ ' + precoEscolhido;
        document.getElementById('form-agendamento').style.display = 'flex';
        mensagem.textContent = '';
        esconderWhatsapp();
    });
});

document.getElementById('voltar').addEventListener('click', function () {
    document.getElementById('cabecalho').style.display = 'none';
    document.getElementById('form-agendamento').style.display = 'none';
    document.getElementById('servicos').style.display = 'flex';
    mensagem.textContent = '';
    esconderWhatsapp();
    limparHorarios();
});

desenharCalendario();
atualizarHorarios();
