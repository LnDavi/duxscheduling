# Agendamento Dux

Aplicativo web gratuito de agendamento com experiência SaaS moderna para criação e compartilhamento de links públicos (individual e grupo), direto no navegador.

## O que já está implementado

- Dashboard com navegação (Dashboard, Agendas, Configurações)
- Wizard passo a passo para criação de agenda
- Preview em tempo real do link público
- Múltiplas agendas por host
- Duplicar agenda
- Ativar/Desativar agenda
- Página pública focada na ação de reservar
- Seleção de data com destaque visual e horários dinâmicos
- Modo individual e modo grupo com contador de vagas
- Lista interna de participantes por agenda (somente painel host)
- Configurações de branding leve (nome/cor), timezone e idioma
- Confirmação de reserva com arquivo `.ics`

## Stack

- Node.js + Express
- Frontend em HTML/CSS/JS (responsivo e mobile first)
- Persistência local em JSON (`data/db.json`)

## Rodar localmente

```bash
npm install
npm run dev
```

Abra `http://localhost:3000`.
