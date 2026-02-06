# Agendamento Dux

Aplicativo web gratuito para criar links públicos de agendamento individual ou em grupo, com interfaces interativas para host e convidados.

## Funcionalidades

- Criação de link público único (`/agendar/:slug`)
- Configuração de disponibilidade por dia da semana, horário e duração do slot
- Data de expiração opcional
- Modo **individual** (1 reserva por horário)
- Modo **grupo** com limite de participantes e contador de vagas
- Página pública para convidados sem login
- Confirmação da reserva e download de convite `.ics`
- Privacidade: convidados não veem dados de outros participantes

## Stack

- Node.js + Express
- Frontend HTML/CSS/JS (rodando direto no navegador)
- Banco simples em JSON local (`data/db.json`) para facilitar evolução open-source

## Rodar localmente

```bash
npm install
npm run dev
```

Abra `http://localhost:3000`.
