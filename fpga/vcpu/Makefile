TOP    = tang_vcpu
DEVICE = GW2AR-LV18QN88C8/I7
FAMILY = GW2A-18C
BUILD  = ../../runs/tang-nano-20k
CST    = ../blink/blink.cst
RTL    = tang_vcpu.v $(wildcard ../../src/*.v)

.PHONY: all prog
all: $(BUILD)/$(TOP).fs

$(BUILD)/$(TOP).json: $(RTL)
	mkdir -p $(BUILD)
	yosys -q -p "read_verilog -sv $(RTL); synth_gowin -top $(TOP) -json $@"

$(BUILD)/$(TOP)_pnr.json: $(BUILD)/$(TOP).json $(CST)
	nextpnr-himbaechel --json $< --write $@ --device $(DEVICE) --freq 27 \
	  --vopt family=$(FAMILY) --vopt cst=$(CST)

$(BUILD)/$(TOP).fs: $(BUILD)/$(TOP)_pnr.json
	gowin_pack -d $(FAMILY) -o $@ $<

prog: $(BUILD)/$(TOP).fs
	openFPGALoader -b tangnano20k -m $<
