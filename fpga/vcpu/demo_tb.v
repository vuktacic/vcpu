`timescale 1ns/1ps

module demo_tb #(parameter STEP_MODE = 0);

    localparam BIT_CYCLES = 234;
    localparam REPORT_BYTES = STEP_MODE ? 14 : 9;
    reg clk = 0;
    reg rx = 1;
    wire[5:0] led;
    wire tx;
    reg[7:0] data;
    reg[REPORT_BYTES*8-1:0] report;
    reg[7:0] expected, first, second;
    reg[7:0] output_byte;
    reg[3:0] pc;
    reg halt;
    reg[15:0] steps;
    integer cpu_edges = 0, instructions = 0;
    integer i;

    tang_vcpu #(.REPORT_CYCLES(STEP_MODE ? 8192 : 4096), .STEP_MODE(STEP_MODE)) dut(
        .clk(clk), .led(led), .uart_rx(rx), .uart_tx(tx)
    );
    always #18.518 clk = ~clk;
    always @(posedge dut.cpu_clk) if(dut.ready) begin
        cpu_edges = cpu_edges + 1;
        if(dut.cpu.fsm_inst.state == dut.cpu.fsm_inst.EXEC) instructions = instructions + 1;
    end

    task read_report;
        integer i, j;
        begin
            for(i = 0; i < REPORT_BYTES; i = i + 1) begin
                @(negedge tx);
                repeat(BIT_CYCLES / 2) @(negedge clk);
                if(tx !== 1'b0) $fatal(1, "missing UART start bit");
                for(j = 0; j < 8; j = j + 1) begin
                    repeat(BIT_CYCLES) @(negedge clk);
                    data[j] = tx;
                end
                repeat(BIT_CYCLES) @(negedge clk);
                if(tx !== 1'b1) $fatal(1, "missing UART stop bit");
                report = {report[REPORT_BYTES*8-9:0], data};
            end
            if(STEP_MODE) begin
                if($sscanf(report, "V,%h,%h,%b,%h", output_byte, pc, halt, steps) != 4)
                    $fatal(1, "invalid UART step report %s", report);
                $display("step=%0d  out=0x%02h (%0d)  pc[3:0]=0x%h  halt=%b", steps, output_byte, output_byte, pc, halt);
            end else if($sscanf(report, "V,%h,%h,%b", output_byte, pc, halt) != 3)
                $fatal(1, "invalid UART report %s", report);
            else $display("out=0x%02h (%0d)  pc[3:0]=0x%h  halt=%b", output_byte, output_byte, pc, halt);
        end
    endtask

    task set_input(input [7:0] value);
        integer previous_edges;
        begin
            previous_edges = cpu_edges;
            send_input("I");
            send_input(value);
            read_report();
            if(cpu_edges != previous_edges || dut.cpu_in !== value)
                $fatal(1, "setting input changed the clock or lost the input byte");
        end
    endtask

    task step_instruction;
        integer previous_steps;
        begin
            previous_steps = steps;
            send_input("S");
            read_report();
            if(steps != previous_steps + 1 || steps != instructions)
                $fatal(1, "expected one instruction, got step %0d with %0d completed instructions", steps, instructions);
            if(dut.cpu.fsm_inst.state !== (halt ? dut.cpu.fsm_inst.HALT : dut.cpu.fsm_inst.FETCH))
                $fatal(1, "CPU paused mid-instruction");
        end
    endtask

    task send_input(input [7:0] value);
        integer bit_index;
        begin
            @(negedge clk);
            rx = 0;
            repeat(BIT_CYCLES) @(negedge clk);
            for(bit_index = 0; bit_index < 8; bit_index = bit_index + 1) begin
                rx = value[bit_index];
                repeat(BIT_CYCLES) @(negedge clk);
            end
            rx = 1;
            repeat(BIT_CYCLES) @(negedge clk);
        end
    endtask

    task check_echo(input [7:0] value);
        begin
            read_report();
            if(output_byte !== value || halt !== 1'b0 || led !== ~value[5:0])
                $fatal(1, "expected echo %02h and CPU running, got %s", value, report);
        end
    endtask

    initial begin
        if($test$plusargs("echo")) begin
            check_echo(8'h00);
            send_input(8'hA5);
            check_echo(8'hA5);
            check_echo(8'hA5);
            send_input(8'h3C);
            check_echo(8'h3C);
            send_input(8'h00);
            check_echo(8'h00);
            $finish;
        end

        read_report();
        if(STEP_MODE) begin
            if(steps !== 16'd0 || pc !== 4'd0 || halt !== 1'b0 || cpu_edges != 0)
                $fatal(1, "CPU did not start paused at PC zero");
            if($value$plusargs("first=%h", first)) begin
                if(!$value$plusargs("second=%h", second)) $fatal(1, "missing second operand");
                set_input(first);
                step_instruction();
                if(pc !== 4'd2 || cpu_edges != 5) $fatal(1, "first step did not finish LD [IN]");
                set_input(second);
            end else set_input("S");
            for(i = 0; !halt && i < 64; i = i + 1) step_instruction();
            if(!halt) $fatal(1, "CPU did not halt within 64 steps");
            i = cpu_edges;
            send_input("S");
            read_report();
            if(cpu_edges != i || steps != instructions) $fatal(1, "step advanced the halted CPU");
        end
        if($value$plusargs("expect=%h", expected)) begin
            if(output_byte !== expected || halt !== 1'b1 || led !== ~expected[5:0])
                $fatal(1, "expected output=%02h and HALT, got %s", expected, report);
        end
        $finish;
    end

    initial begin
        #(STEP_MODE ? 120000000 : 6000000);
        $fatal(1, "timed out waiting for UART status");
    end

endmodule
