# Home View

Uma casa em 3D para andar em primeira pessoa, no navegador do celular ou do computador. Os cômodos foram escaneados com o LiDAR do iPhone, refeitos no Blender a partir dos scans e de fotos, e são desenhados com [three.js](https://threejs.org).

**Jogar: https://phsilvacabral.github.io/home-view/**

## O que já tem

- Quarto do Pedro, Quarto da Ester e o corredor entre os dois
- Portas e cortinas que abrem e fecham
- Espelhos que refletem ao vivo
- Janela de vidro com vista para o quintal no Quarto da Ester
- Uma pessoa de 1,80 m, com colisão nas paredes e nos móveis

## Como andar

| | Celular | Computador |
|---|---|---|
| Andar | arraste do lado esquerdo da tela | W A S D |
| Olhar | arraste do lado direito | mouse |
| Abrir e fechar | toque na porta, na cortina ou no botão | E |
| Mais rápido | arraste mais longe do centro | Shift |

## Rodar no próprio computador

O jogo não precisa de instalação, só de um servidor de arquivos:

```sh
python3 -m http.server 8000
```

Depois, abra http://localhost:8000.

## Onde fica cada coisa

| Pasta | O que tem |
|---|---|
| `index.html`, `js/` | a página e o código do jogo |
| `casa/casa.json` | a planta: cômodos, portas, cortinas e lâmpadas, em metros |
| `casa/<cômodo>/atual/` | o modelo, a sombra, a luz e a colisão de cada cômodo |
| `casa/portas/`, `casa/comum/` | as portas e as imagens que mais de um cômodo usa |
| `lib/` | three.js 0.187.0 (licença MIT) |
