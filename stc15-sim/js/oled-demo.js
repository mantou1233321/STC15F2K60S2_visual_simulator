// Build an ordinary A51 data table for the example. The display only sees I²C traffic.
(function (STC) {
  'use strict';
  const letters={
    S:[31,16,16,31,1,1,31], T:[31,4,4,4,4,4,4], C:[15,16,16,16,16,16,15],
    1:[4,12,4,4,4,4,14], 5:[31,16,16,30,1,1,30], I:[14,4,4,4,4,4,14],
    2:[30,1,1,14,16,16,31], O:[14,17,17,17,17,17,14], L:[16,16,16,16,16,16,31],
    E:[31,16,16,30,16,16,31], D:[30,17,17,17,17,17,30]
  };
  const pixels=new Uint8Array(128*7);
  function dot(x,y) { pixels[128*(y>>3)+x]|=1<<(y&7); }
  function text(s,y,k) {
    const left=(128-(s.length*6-1)*k)/2;
    Array.from(s).forEach((letter,i)=>{
      if (letter===' ') return;
      for (let dy=0;dy<7*k;dy++) for (let dx=0;dx<5*k;dx++) {
        if (letters[letter][Math.floor(dy/k)]&(16>>Math.floor(dx/k))) dot(Math.floor(left)+(6*k*i)+dx,y+dy);
      }
    });
  }
  text('STC15',6,4);
  text('I2C OLED',39,2);
  for(let x=0;x<128;x++) dot(x,0);
  const rows=[];
  for(let i=0;i<pixels.length;i+=16) {
    rows.push('DB '+Array.from(pixels.slice(i,i+16)).join(','));
  }

  STC.oledDemo=`; SSD1306 128x64 + PCF8574
; SCL=P1.0, SDA=P1.1, 7-bit addresses 3CH / 20H
CLKPIN BIT P1.0
DATPIN BIT P1.1
ORG 0000H
MOV SP,#60H
MOV DPTR,#INITDATA
MOV R5,#INITEND-INITDATA
LCALL STARTBUS
INITLOOP: LCALL FROMROM
          DJNZ R5,INITLOOP
LCALL STOPBUS

; First seven pages, 7 x 128 bytes
LCALL STREAM
MOV DPTR,#IMAGE
MOV R6,#7
PAGELOOP: MOV R5,#128
COLUMN:   LCALL FROMROM
          DJNZ R5,COLUMN
          DJNZ R6,PAGELOOP
LCALL STOPBUS

; Read PCF8574 and show the eight inputs on the last page
UPDATE: LCALL STARTBUS
        MOV A,#41H
        LCALL SEND
        MOV R4,#8
        CLR A
READBIT: SETB CLKPIN
         MOV C,DATPIN
         RLC A
         CLR CLKPIN
         DJNZ R4,READBIT
        MOV R3,A
        SETB DATPIN
        SETB CLKPIN
        CLR CLKPIN
        LCALL STOPBUS
        MOV P2,A
        LCALL STARTBUS
        MOV A,#78H
        LCALL SEND
        CLR A
        LCALL SEND
        MOV A,#20H
        LCALL SEND
        MOV A,#02H
        LCALL SEND
        MOV A,#0B7H
        LCALL SEND
        CLR A
        LCALL SEND
        MOV A,#10H
        LCALL SEND
        LCALL STOPBUS
        LCALL STREAM
        MOV R6,#8
NEXTBIT: MOV A,R3
         RL A
         MOV R3,A
         MOV R5,#14
         JB ACC.0,HIGHBIT
         MOV A,#42H
         SJMP DRAW
HIGHBIT: MOV A,#7EH
DRAW:    LCALL SEND
         DJNZ R5,DRAW
         CLR A
         LCALL SEND
         LCALL SEND
         DJNZ R6,NEXTBIT
         LCALL STOPBUS
         LJMP UPDATE

STREAM: LCALL STARTBUS
        MOV A,#78H
        LCALL SEND
        MOV A,#40H
        LJMP SEND
FROMROM: CLR A
         MOVC A,@A+DPTR
         INC DPTR
         LJMP SEND
STARTBUS: SETB DATPIN
          SETB CLKPIN
          CLR DATPIN
          CLR CLKPIN
          RET
STOPBUS: CLR DATPIN
         SETB CLKPIN
         SETB DATPIN
         RET
SEND: MOV R7,#8
BITLOOP: MOV C,ACC.7
         MOV DATPIN,C
         SETB CLKPIN
         RL A
         CLR CLKPIN
         DJNZ R7,BITLOOP
      SETB DATPIN
      SETB CLKPIN
      MOV C,DATPIN
      CLR CLKPIN
      RET
INITDATA: DB 78H,00H,0AEH,0D5H,80H,0A8H,3FH,0D3H,0,40H
          DB 8DH,14H,20H,00H,0A1H,0C8H,0DAH,12H,81H,0CFH
          DB 0D9H,0F1H,0DBH,40H,0A4H,0A6H,0AFH,0B0H,0,10H
INITEND:
IMAGE:
`+rows.join('\n')+'\nEND';
})(globalThis.STC);
