TOP    = blink
DEVICE = GW2AR-LV18QN88C8/I7
FAMILY = GW2A-18C

all: $(TOP).fs

$(TOP).json: $(TOP).v
	yosys -q -p "read_verilog $<; synth_gowin -top $(TOP) -json $@"

$(TOP)_pnr.json: $(TOP).json $(TOP).cst
	nextpnr-himbaechel --json $< --write $@ --device $(DEVICE) \
	  --vopt family=$(FAMILY) --vopt cst=$(TOP).cst

$(TOP).fs: $(TOP)_pnr.json
	gowin_pack -d $(FAMILY) -o $@ $<

prog: $(TOP).fs
	openFPGALoader -b tangnano20k $<

clean:
	rm -f *.json *.fs